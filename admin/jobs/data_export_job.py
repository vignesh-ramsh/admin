"""admin.jobs.data_export_job — the background job `start_export`
(admin/api/data_export_api.py) enqueues. Deliberately NOT in api/ — this
isn't a whitelisted HTTP endpoint, it's a plain, importable module-level
function (arc.relay.enqueue()'s check_resolvable rejects closures, and it
needs a real (module, qualname) any process can re-import).

Reads through admin._pagination.cursor_page — the exact same primitive
list_rows/data_api.py already uses, one page of rows in memory at a time
regardless of table size, never "fetch everything, then write." An export
in another order than by id takes the ids in that order first (`_pages`).
Writes the generated file in one shot at the end via arc.filer.upload() —
there's no streaming-upload primitive in filer to write incrementally, so
the output file itself (not the input table) is what has to fit in memory.
"""

from __future__ import annotations

import csv
import io
import logging
from collections.abc import AsyncIterator
from typing import Any, Final

import arc

from admin._coerce import coerce_filters
from admin._pagination import cursor_page, parse_order_by, sorted_ids
from admin._security import redact_row

logger = logging.getLogger("admin.jobs.data_export")

# Final: lets arc.relay's generated per-table overloads (arc stubs) narrow
# every arc.relay.*(JOB_TABLE, ...) call below to this literal table and
# validate its field names — a plain `str` assignment doesn't get that
# narrowing outside this module's own local flow.
JOB_TABLE: Final = "_data_import_export_job"

_PAGE_SIZE = 500
_PROGRESS_EVERY_ROWS = 500
_PROGRESS_EVERY_SECONDS = 2.0

_CONTENT_TYPE = {
    "csv": "text/csv",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


# A spreadsheet application (Excel, LibreOffice, Sheets) treats a cell
# whose text STARTS with one of these as a formula, not literal text — the
# classic =HYPERLINK(...)/=WEBSERVICE(...)/cmd|'/c calc'!A1 exfiltration/
# execution chain, triggered the instant whoever downloaded this export
# opens it. The values being exported here are ordinary business data
# (employee names, chat messages, ...) — genuinely attacker-influenced,
# not staff-authored, so this isn't a hypothetical.
_FORMULA_LEAD_CHARS = ("=", "+", "-", "@", "\t", "\r")


def _safe_cell(value: Any) -> Any:
    """Prefixes a single U+0027 (apostrophe) — the standard "force this
    cell to be read as text" marker every major spreadsheet app already
    honors — rather than stripping the leading character, so the
    exported value still round-trips byte-for-byte on re-import
    (unquoted_cell). Only
    ever touches a str; a number/bool/etc. can't begin with any of these
    characters in a way that would parse as a formula."""
    if isinstance(value, str) and value.lstrip("'").startswith(_FORMULA_LEAD_CHARS):
        return "'" + value
    return value


def unquoted_cell(value: Any) -> Any:
    """What _safe_cell was given: an import takes the apostrophe off again. (A text that already starts with one before
    such a character gets another one, so nothing else is ever taken for it.)"""
    if isinstance(value, str) and value.startswith("'") and value.lstrip("'").startswith(_FORMULA_LEAD_CHARS):
        return value[1:]
    return value


def _escape_like(value: str) -> str:
    """Same escaping relay.query._escape_like/data_api.py's own copy do —
    duplicated rather than shared, matching this codebase's own established
    call for a helper this small (data_api.py's own docstring: "copied
    rather than imported since it's two lines and already duplicated
    once")."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


#: Same bound and reasoning as data_api.py's own _MAX_SEARCH_TERMS —
#: kept in sync by hand, same duplication posture as this whole function.
_MAX_SEARCH_TERMS = 10


def _search_where(schema, search: list[str] | None) -> tuple[str, list]:
    """Same shape as data_api.py's own _search_where — free-text search
    OR'd across the table's list-view columns, cast ::text so it works
    uniformly across column types. Kept in sync by hand (see that
    function's own docstring for the reasoning already established
    there)."""
    if not search:
        return "", []
    if len(search) > _MAX_SEARCH_TERMS:
        arc.relay.throw(
            f"Search supports at most {_MAX_SEARCH_TERMS} terms, got {len(search)}.",
            status=400,
            code="too_many_search_terms",
        )
    columns = [f.name for f in schema.fields if f.is_column() and f.list][:6]
    columns = ["id", *columns]
    clauses: list[str] = []
    params: list = []
    for term in search:
        term = term.strip()
        if not term:
            continue
        for col in columns:
            params.append(f"%{_escape_like(term)}%")
            clauses.append(f'"{col}"::text ILIKE ${len(params)} ESCAPE \'\\\'')
    if not clauses:
        return "", []
    return "(" + " OR ".join(clauses) + ")", params


async def _pages(table: str, schema, settings: dict) -> AsyncIterator[tuple[list[dict], int | None]]:
    """The rows to export, a page at a time, each with the total (None after the first page).

    By id, a page starts where the last one ended, which the primary key makes cheap. Any other order is sorted once,
    for the ids, and the rows are read by id: sorted page by page, a big table would be sorted again for each page. A
    row deleted in between is left out."""
    # The settings went through JSON since start_export converted the operands: a date is text again.
    filters = coerce_filters(schema, settings.get("filters"))
    where = _search_where(schema, settings.get("search"))
    sorts = parse_order_by(settings.get("order_by"))  # an export queued before exports had an order has none
    fields = list(dict.fromkeys(["id", *settings["fields"]]))
    if [name for name, _ in sorts] == ["id"]:
        cursor, total, first = None, None, True
        while first or cursor is not None:
            # with_total only on the FIRST page — a keyset page is
            # O(limit), but count(*) is O(matching rows): 2000 full-table
            # counts for a 1M-row export otherwise.
            rows, cursor, total = await cursor_page(
                table, schema, fields=fields, filters=filters, order_by=sorts, after=cursor, limit=_PAGE_SIZE,
                extra_where=where[0], extra_params=where[1], with_total=first,
            )  # fmt: skip
            first = False
            yield rows, total
        return
    ids = await sorted_ids(table, schema, sorts, filters=filters, extra_where=where[0], extra_params=where[1])
    for start in range(0, max(len(ids), 1), _PAGE_SIZE):
        page = ids[start : start + _PAGE_SIZE]
        rows, _, _ = await cursor_page(
            table, schema, fields=fields, limit=_PAGE_SIZE, extra_where='"id" = ANY($1)', extra_params=[page], with_total=False
        )
        by_id = {row["id"]: row for row in rows}
        yield [by_id[id] for id in page if id in by_id], None if start else len(ids)


async def _run_export_job(job_id: str) -> None:
    job = await arc.relay.get(JOB_TABLE, job_id, arc.relay.all_columns(JOB_TABLE))
    if job is None:
        logger.error(f"export job {job_id} vanished before it could run")
        return

    await arc.relay.save(JOB_TABLE, {"id": job_id, "status": "Running", "started_at": arc.tz.utcnow()}, new_transaction=True)

    try:
        settings = job["settings"]
        fields: list[str] = settings["fields"]
        format_: str = settings["format"]
        schema = arc.pgdb.schema(job["table"])

        rows_written = 0
        rows_total: int | None = None
        buf = io.StringIO()
        writer: "csv.writer | None" = None
        wb = ws = None
        if format_ == "xlsx":
            import openpyxl

            wb = openpyxl.Workbook(write_only=True)
            ws = wb.create_sheet(title=job["table"][:31] or "export")
            ws.append(fields)
        else:
            writer = csv.writer(buf)
            writer.writerow(fields)

        last_progress_at = arc.tz.utcnow().timestamp()
        async for page_rows, total in _pages(job["table"], schema, settings):
            if rows_total is None:
                rows_total = total
                await arc.relay.save(JOB_TABLE, {"id": job_id, "stats": {"total": rows_total, "processed": 0}}, new_transaction=True)
            for row in page_rows:
                row = redact_row(row)  # as on the screen: a password hash never leaves
                values = [row.get(f) for f in fields]
                if writer is not None:
                    writer.writerow(["" if v is None else _safe_cell(v) for v in values])
                else:
                    ws.append([None if v is None else _safe_cell(str(v)) for v in values])
                rows_written += 1

            now_ts = arc.tz.utcnow().timestamp()
            if rows_written % _PROGRESS_EVERY_ROWS == 0 or now_ts - last_progress_at >= _PROGRESS_EVERY_SECONDS:
                await arc.relay.save(JOB_TABLE, {"id": job_id, "stats": {"total": rows_total, "processed": rows_written}}, new_transaction=True)
                last_progress_at = now_ts

        await arc.relay.save(JOB_TABLE, {"id": job_id, "stats": {"total": rows_total, "processed": rows_written}}, new_transaction=True)

        if writer is not None:
            content = buf.getvalue().encode("utf-8")
        else:
            out = io.BytesIO()
            wb.save(out)
            content = out.getvalue()

        file_row = await arc.filer.upload(
            content,
            filename=f"{job['table']}_export.{format_}",
            content_type=_CONTENT_TYPE[format_],
            private=True,
        )
        await arc.relay.save(
            JOB_TABLE,
            {"id": job_id, "status": "Completed", "file": file_row["id"], "finished_at": arc.tz.utcnow()}, new_transaction=True,
        )
    except Exception as exc:  # noqa: BLE001 - a background job must record its own failure, never crash silently
        logger.error(f"export job {job_id} failed: {exc}")
        await arc.relay.save(
            JOB_TABLE, {"id": job_id, "status": "Failed", "error": str(exc), "finished_at": arc.tz.utcnow()}, new_transaction=True
        )
