"""admin.api.data_jobs_api — the shared surface for the standalone Data
Import & Export page: list every job (either direction), poll one job's
live status, and prune old finished ones. Direction-specific actions
(start_import/commit_import/replace_import_file/resume_import,
start_export) stay in their own data_import_api.py/data_export_api.py —
this file is only what genuinely doesn't care which direction a job is.
"""

from __future__ import annotations

from typing import Final

import arc

from admin._dataops import load_filerfile_row_by_id
from admin._pagination import cursor_page

# Final: lets arc.relay's generated per-table overloads (arc stubs) narrow
# every arc.relay.*(JOB_TABLE, ...) call below to this literal table and
# validate its field names — a plain `str` assignment doesn't get that
# narrowing outside this module's own local flow.
JOB_TABLE: Final = "_data_import_export_job"

_DIRECTIONS = frozenset({"Import", "Export"})
_TERMINAL_STATUSES = frozenset({"Completed", "CompletedWithErrors", "Failed"})


_STATUSES = ("Queued", "PendingReview", "Running", "Completed", "CompletedWithErrors", "Failed")


def _escape_like(value: str) -> str:
    """A literal % or _ in a search must not become a wildcard."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _file_names(file_ids: list) -> dict[str, str]:
    """{filerfile id: the name it was uploaded as}, for several jobs in one query."""
    ids = sorted({str(i) for i in file_ids if i})
    if not ids:
        return {}
    rows = await arc.relay.list("filerfile", fields=["id", "original_filename"], filters={"id": {"in": ids}}, limit=None)
    return {str(r["id"]): r["original_filename"] for r in rows}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_data_jobs(
    direction: str | None = None,
    table: str | None = None,
    status: str | None = None,
    after: str | None = None,
    limit: int = 50,
    q: str | None = None,
) -> dict:
    """Cursor-paginated jobs of both directions, newest first: `{rows, next_cursor, total}`.

    `status` is one status or several separated by commas ("Queued,Running"). `q` is free text over
    the table and who started the job. Each row is the whole job plus `file_name`, what an
    import's file was called when it was uploaded (None for an export, or once the file is gone)."""
    schema = arc.pgdb.schema(JOB_TABLE)
    filters: dict = {}
    if direction:
        if direction not in _DIRECTIONS:
            arc.relay.throw(f"Direction must be one of {sorted(_DIRECTIONS)}.", code="bad_direction")
        filters["direction"] = direction
    if table:
        filters["table"] = table
    if status:
        wanted = [part.strip() for part in status.split(",") if part.strip()]
        unknown = [part for part in wanted if part not in _STATUSES]
        if unknown or not wanted:
            arc.relay.throw(f"Status must be one or more of {list(_STATUSES)}.", code="bad_status")
        filters["status"] = wanted[0] if len(wanted) == 1 else {"in": wanted}
    extra_where, extra_params = "", []
    if q and q.strip():
        extra_where = "(\"table\" ILIKE $1 ESCAPE '\\' OR created_by ILIKE $1 ESCAPE '\\')"
        extra_params = [f"%{_escape_like(q.strip())}%"]
    rows, next_cursor, total = await cursor_page(
        JOB_TABLE,
        schema,
        fields=arc.relay.all_columns(JOB_TABLE),  # type: ignore  # cursor_page wants list[str]; all_columns() is intentionally narrower (see arc/stubs.py)
        filters=filters or None,
        order_by=("id", True),  # a system table has no created_at; its id is a UUIDv7, so newest first
        after=after,
        limit=limit,
        extra_where=extra_where,
        extra_params=extra_params,
    )
    names = await _file_names([r["file"] for r in rows if r["direction"] == "Import"])
    for row in rows:
        row["file_name"] = names.get(str(row["file"])) if row["file"] else None
    return {"rows": rows, "next_cursor": next_cursor, "total": total}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_data_jobs_by_status() -> dict:
    """`{counts: {status: n}}` over every job, a status with no jobs counted as 0. The page's filter
    pills and the sidebar badge read this instead of paging through the log."""
    rows = await arc.relay.sql(f'SELECT status, count(*) AS n FROM "{JOB_TABLE}" GROUP BY status')
    counts = {status: 0 for status in _STATUSES}
    counts.update({r["status"]: int(r["n"]) for r in rows if r["status"] in counts})
    return {"counts": counts}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_data_job(job_id: str) -> dict:
    """Same shape for both directions; download_url/scan_pending are
    computed fresh on every poll (never stored — a signed URL expires)
    and only ever populated for a Completed Export."""
    job = await arc.relay.get(JOB_TABLE, job_id, arc.relay.all_columns(JOB_TABLE))
    if job is None:
        arc.relay.throw("Job not found.", status=404, code="not_found")

    job["download_url"] = None
    job["scan_pending"] = False
    job["file_name"] = None
    if job["direction"] == "Import" and job.get("file"):
        job["file_name"] = (await _file_names([job["file"]])).get(str(job["file"]))
    if job["direction"] == "Export" and job["status"] == "Completed" and job.get("file"):
        file_row = await load_filerfile_row_by_id(job["file"])
        if file_row is None:
            job["error"] = job["error"] or "exported file is missing"
        elif file_row["status"] not in ("clean", "skipped"):
            job["scan_pending"] = True
        else:
            job["download_url"] = await arc.filer.sign_url(file_row["file_id"])
    return job


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def prune_data_import_export_log(older_than_days: int = 30) -> dict:
    """Hard-deletes job log rows that are already finished (Completed/
    CompletedWithErrors/Failed — never Queued/PendingReview/Running,
    regardless of age) and older than the cutoff. For a pruned IMPORT
    job, its _data_import_row staging rows are deleted too — there's no
    reason to keep a per-row audit trail for a job whose own summary row
    is gone. The export job's own generated file (if any) is left alone;
    filer's own purge-after-days policy reclaims it independently, same
    as any other file admin never explicitly deletes."""
    cutoff = arc.tz.ago(days=older_than_days)
    to_prune = await arc.relay.list(
        JOB_TABLE,
        fields=["id", "direction"],
        filters={"status": {"in": sorted(_TERMINAL_STATUSES)}, "finished_at": {"lt": cutoff}},
        limit=None,
    )
    if not to_prune:
        return {"ok": True, "deleted": 0}

    import_job_ids = [j["id"] for j in to_prune if j["direction"] == "Import"]
    if import_job_ids:
        row_ids = await arc.relay.list(
            "_data_import_row", fields=["id"], filters={"job": {"in": import_job_ids}}, limit=None
        )
        if row_ids:
            await arc.relay.delete_many("_data_import_row", [r["id"] for r in row_ids])

    await arc.relay.delete_many(JOB_TABLE, [j["id"] for j in to_prune])
    return {"ok": True, "deleted": len(to_prune)}
