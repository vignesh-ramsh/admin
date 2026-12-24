"""admin.jobs.data_import_job — the background work `start_import`/
`commit_import`/`resume_import` (admin/api/data_import_api.py) enqueue.
Deliberately NOT in api/ — same reasoning as data_export_job.py's own
module docstring.

Two separate phases, two separate entry points, because the job now
stops for a mandatory human checkpoint between them (2026-08-25 design):

  `_run_import_stage`  Queued -> PendingReview. Streams the uploaded file
                        once into _data_import_row (unchanged from the
                        original single-phase design), then a full
                        column-level precheck (coercion + REFERENCE
                        existence) over every staged row — WITHOUT writing
                        anything to the target table. Bad rows are marked
                        failed with their error; the job then stops and
                        waits for a human to either commit or replace the
                        file (admin/api/data_import_api.py's
                        replace_import_file, only valid in Queued/
                        PendingReview).

  `_run_import_commit`  PendingReview -> Running -> a terminal status.
                        The actual write pass, unchanged in spirit from
                        the original all-in-one job: batched writes via
                        arc.relay.save_many, abort/skip semantics per
                        job["settings"]["on_error"]. Also what a resumed
                        run re-enters directly (resume is retry-only, see
                        below — it never re-stages).

Resume is retry-only, by design (confirmed with the user, not an
oversight): re-processing only ever reads back already-stored
_data_import_row.raw_data, never the original file again. That's what
makes a resumed run cheap and correct without needing the upload to still
exist, but it also means a row that failed because of a genuinely bad
cell in the source file will fail again on resume — fixing that requires
replacing the file (while still Queued/PendingReview) or starting a fresh
import, not resuming this one.

Every write here has `new_transaction=True`: a job is one transaction by default (saved together at the
end), and an import must show its progress, keep the rows that did go in, and not hold a large table's rows
locked for as long as the file takes.
"""

from __future__ import annotations

import logging
import time
from typing import Any, AsyncIterator, Final

import arc

from admin._coerce import CoercionError, coerce_value
from admin._dataops import require_not_protected
from admin._pagination import cursor_page
from admin.jobs._file_reading import read_all_rows

logger = logging.getLogger("admin.jobs.data_import")

# Final: lets arc.relay's generated per-table overloads (arc stubs) narrow
# every arc.relay.*(JOB_TABLE, ...) call below to this literal table and
# validate its field names — a plain `str` assignment doesn't get that
# narrowing outside this module's own local flow.
JOB_TABLE: Final = "_data_import_export_job"

_BOOKKEEPING_BATCH = 100
_ABORT_CHUNK = 2000
_SKIP_OPTIMISTIC_BATCH = 20
_REFERENCE_CHUNK = 1000
_PROGRESS_EVERY_ROWS = 200
_PROGRESS_EVERY_SECONDS = 2.0
#: Batch size for the chunked _data_import_row scan (_iter_work_row_batches)
#: that replaced a single `limit=None` fetch of the whole job's work queue.
#: Same order of magnitude as _ABORT_CHUNK — this governs how many
#: {id, row_number, raw_data} rows are held in memory AT ONCE, not how
#: many get written in one statement (abort mode still writes in its own
#: _ABORT_CHUNK-sized groups within one page when a page is larger).
_WORK_ROW_SCAN_BATCH = 2000

#: import_type -> (allow_insert, allow_update) passed straight through to
#: arc.relay.save/save_many — "update" and "upsert" both require job["settings"]
#: ["match_on"] to be non-empty (enforced at start_import time; without a
#: match_on every row falls into save_many's own "insert" bucket, which
#: would immediately violate allow_insert=False for the whole batch).
_WRITE_MODE = {
    "insert": (True, False),
    "update": (False, True),
    "upsert": (True, True),
}


async def _resolve_references(
    schema: Any, column_mapping: dict[str, str], row_dicts: AsyncIterator[dict[str, Any]]
) -> dict[str, set[str]]:
    """{field_name: set of raw string values that already exist on the
    reference's real target column} — one arc.relay.list() call per
    REFERENCE column for the WHOLE work queue, never per-chunk, never
    per-row (mirrors relay.crud.save_many's own match_on distinct-value
    batching, for the same reason: this is what keeps it fast).

    `row_dicts` is a single-use async iterator (a chunked scan over
    _data_import_row, not a materialized list — see
    _iter_work_row_batches) — collects EVERY reference field's distinct
    values in ONE pass over it, not one pass per field the way a
    materialized list could afford to do, since a second pass over an
    already-exhausted async generator would just see nothing.

    What "the reference's real target column" is depends on
    Field.target_field (see pgdb.migrate.resolve_ref_columns): unset ->
    this column is a raw UUID FK to target.id, so the file must supply
    that id directly, existence is checked against target.id, and the id
    string is written straight through. Set -> the column's REAL physical
    type is THAT field's own type (e.g. a plain STRING FK against a
    UNIQUE non-PK column, not UUID at all) — the file's raw value IS the
    natural key, existence is checked against that column instead, and
    it's written straight through unchanged too. Either way there is no
    "resolve this string to a different id" step — pgdb's own design
    already puts the resolvable value directly in the column; a UUID
    object is not what a target_field-typed column wants (confirmed the
    hard way: asyncpg rejects one with "expected str, got UUID")."""
    columns_by_name = schema.columns_by_name
    file_col_by_field = {v: k for k, v in column_mapping.items()}
    reference_fields = [f for f in set(column_mapping.values()) if columns_by_name[f].type == "REFERENCE"]
    if not reference_fields:
        return {}

    file_col_for = {f: file_col_by_field[f] for f in reference_fields}
    distinct_by_field: dict[str, set[str]] = {f: set() for f in reference_fields}
    async for raw in row_dicts:
        for field_name in reference_fields:
            value = raw.get(file_col_for[field_name])
            if value not in (None, ""):
                distinct_by_field[field_name].add(str(value))

    schemas_by_stem = {s.source_path.stem: s for s in arc.pgdb.schemas()}
    valid_by_field: dict[str, set[str]] = {}
    for field_name in reference_fields:
        field = columns_by_name[field_name]
        target_schema = schemas_by_stem.get(field.target)
        lookup_column = field.target_field or "id"
        distinct = distinct_by_field[field_name]
        valid: set[str] = set()
        if target_schema is not None and distinct:
            values = list(distinct)
            for i in range(0, len(values), _REFERENCE_CHUNK):
                chunk = values[i : i + _REFERENCE_CHUNK]
                matches = await arc.relay.list(
                    target_schema.table, fields=[lookup_column], filters={lookup_column: {"in": chunk}}, limit=None  # type: ignore  # target_schema.table is resolved at runtime, not a literal
                )
                valid.update(str(m[lookup_column]) for m in matches)
        valid_by_field[field_name] = valid
    return valid_by_field


async def _iter_work_row_batches(job_id: str, batch_size: int) -> AsyncIterator[list[dict]]:
    """Yields the job's pending/failed _data_import_row rows in
    row_number order, one bounded batch at a time — the chunked
    replacement for a single `arc.relay.list(..., limit=None)` fetch of
    the WHOLE job's work queue. Built on admin._pagination.cursor_page,
    the same keyset-pagination primitive every other admin list endpoint
    already uses, rather than hand-rolling a second one.

    Safe to call while a CONCURRENT pass is updating already-yielded
    rows' own `status` (skip mode's single streaming pass, and abort
    mode's write pass both do exactly this): cursor_page's keyset
    condition excludes earlier rows by `row_number` POSITION, not by
    re-evaluating `status` on each page — a row this function already
    yielded is never reconsidered by a later page regardless of what its
    status becomes in the meantime."""
    schema = arc.pgdb.schema("_data_import_row")
    cursor: str | None = None
    while True:
        rows, cursor, _total = await cursor_page(
            "_data_import_row",
            schema,
            fields=["id", "row_number", "raw_data"],
            filters={"job": job_id, "status": {"in": ["pending", "failed"]}},
            order_by=("row_number", False),
            after=cursor,
            limit=batch_size,
            with_total=False,
        )
        if not rows:
            return
        yield rows
        if cursor is None:
            return


async def _iter_raw_data(job_id: str, batch_size: int) -> AsyncIterator[dict[str, Any]]:
    """Flattens _iter_work_row_batches into individual raw_data dicts —
    _resolve_references' own input shape."""
    async for batch in _iter_work_row_batches(job_id, batch_size):
        for w in batch:
            yield w["raw_data"]


def reading_finished(job: dict[str, Any]) -> bool:
    """Whether the whole file has been copied into _data_import_row. The total is saved last, after the last
    row, so rows without one are the start of a file whose reading was cut short."""
    return (job.get("stats") or {}).get("total") is not None


def _build_row(
    raw_data: dict[str, Any],
    column_mapping: dict[str, str],
    columns_by_name: dict[str, Any],
    valid_by_field: dict[str, set[str]],
    null_on_empty: bool,
    import_type: str,
) -> tuple[dict | None, str | None]:
    """One mapped-and-coerced row ready for arc.relay.save/save_many, or
    (None, error) if a cell couldn't be turned into something writable.

    Column-level only (coercion + REFERENCE existence) — deliberately
    does NOT check whether an "update"/"upsert" row's match_on actually
    matches an existing target row. Same posture pgdb.validation already
    takes with unique/FK constraints: cheap to check up front is checked
    up front (that's what this function IS), the rest is caught at write
    time (allow_insert/allow_update's own batch-level rejection, surfaced
    exactly like any other write-time failure).

    null_on_empty=False (the default, 2026-08-26 design) means an empty
    file cell is OMITTED from the payload entirely rather than coerced to
    None — the target column keeps whatever it already had (or its own
    DEFAULT on insert) instead of every column-not-in-this-row-of-the-
    file getting silently wiped, which is what unconditionally coercing
    ""->None here used to do on every partial-column update file.
    null_on_empty=True restores that old behavior verbatim: an empty cell
    explicitly writes None. Either way, an empty cell on a REQUIRED field
    is only ever silently tolerated for "update" (existing row keeps its
    value, nothing required about NOT touching a column) — "insert"/
    "upsert" can both still insert a brand new row for this line, where a
    required column with no value would just fail as a confusing NOT NULL
    violation later; caught here instead, with a clear message, while
    it's cheap to check. The one exception is a UUID with "auto_generate": its
    empty cell is left out of the row, so the database generates the value."""
    out: dict[str, Any] = {}
    for file_col, field_name in column_mapping.items():
        raw_value = raw_data.get(file_col)
        field = columns_by_name[field_name]
        is_empty = raw_value in (None, "")

        if is_empty and not null_on_empty:
            # An auto-generated UUID may be empty even when required: the key is left out and the database makes it.
            if field.required and not field.auto_generate and import_type != "update":
                return None, f"'{field_name}': required and empty in the source file"
            continue

        if field.type == "REFERENCE":
            if is_empty:
                out[field_name] = None
                continue
            if str(raw_value) not in valid_by_field.get(field_name, set()):
                return None, f"'{field_name}': no matching row for {raw_value!r}"
            out[field_name] = str(raw_value)
            continue
        try:
            out[field_name] = coerce_value(field, raw_value)
        except CoercionError as exc:
            return None, str(exc)
    return out, None


async def _ensure_row_bookkeeping(job: dict) -> None:
    """Streams the file once, inserts one _data_import_row per data row, and
    saves the total last. _run_import_stage can be run again for the same
    job_id (a background task queue's normal at-least-once semantics, not a
    hypothetical): a finished reading (reading_finished) is then left as it
    is, or every row would be doubled; one that was cut short (a crash, a
    bad line in the file) starts again from the top, or the rest of the file
    would be lost without a word. replace_import_file clears the total, so a
    new file is read for real."""
    if reading_finished(job):
        return
    await arc.relay.sql('DELETE FROM "_data_import_row" WHERE job = $1', job["id"], new_transaction=True)

    file_row = await arc.relay.get("filerfile", job["file"], ["storage", "storage_key", "original_filename"])
    columns, data_rows = await read_all_rows(file_row)

    batch: list[dict] = []
    row_number = 0
    async for raw_row in data_rows:
        row_number += 1
        raw_data = dict(zip(columns, raw_row))
        batch.append({"job": job["id"], "row_number": row_number, "raw_data": raw_data, "status": "pending"})
        if len(batch) >= _BOOKKEEPING_BATCH:
            await arc.relay.save_many("_data_import_row", batch, new_transaction=True)  # type: ignore  # batch accumulates via .append(), not a literal — see arc/stubs.py's _relay_stub_source docstring
            batch = []
    if batch:
        await arc.relay.save_many("_data_import_row", batch, new_transaction=True)  # type: ignore  # batch accumulates via .append(), not a literal — see arc/stubs.py's _relay_stub_source docstring

    await arc.relay.save(JOB_TABLE, {"id": job["id"], "stats": {"total": row_number, "succeeded": 0, "failed": 0}}, new_transaction=True)


async def _refuse_protected_table(job: dict[str, Any]) -> bool:
    """True (and the job marked Failed) when the job's target table is one the Data Browser may not
    write. start_import checks this too, but the job row is plain data that the background phases
    read back, so the check has to sit where the table is finally used."""
    try:
        require_not_protected(job["table"])
    except Exception as exc:  # noqa: BLE001 - relay.throw raises its own error type; any refusal marks the job Failed
        logger.error(f"import job {job['id']} refused: {exc}")
        await arc.relay.save(
            JOB_TABLE, {"id": job["id"], "status": "Failed", "error": str(exc), "finished_at": arc.tz.utcnow()}, new_transaction=True
        )
        return True
    return False


async def _run_import_stage(job_id: str) -> None:
    """Queued -> PendingReview (or Failed, if staging itself blows up —
    e.g. the target table was dropped after start_import validated it).
    Writes nothing to the target table; see module docstring."""
    job = await arc.relay.get(JOB_TABLE, job_id, arc.relay.all_columns(JOB_TABLE))
    if job is None:
        logger.error(f"import job {job_id} vanished before staging could run")
        return
    if await _refuse_protected_table(job):
        return

    await arc.relay.save(JOB_TABLE, {"id": job_id, "status": "Running", "started_at": arc.tz.utcnow()}, new_transaction=True)

    try:
        await _ensure_row_bookkeeping(job)
        # _ensure_row_bookkeeping just wrote the real stats.total onto this
        # job row (or, on a redelivered/retried call, already had it from
        # the earlier attempt) — the `job` dict above predates that write,
        # so the total has to be re-read fresh here rather than trusted
        # from the stale copy still in hand.
        staged = await arc.relay.get(JOB_TABLE, job_id, ["stats"])
        total = staged["stats"]["total"] if staged and staged.get("stats") else None

        schema = arc.pgdb.schema(job["table"])
        columns_by_name = schema.columns_by_name
        settings = job["settings"]
        column_mapping: dict[str, str] = settings["column_mapping"]
        null_on_empty = bool(settings.get("null_on_empty", False))
        import_type = settings.get("import_type", "upsert")

        valid_by_field = await _resolve_references(
            schema, column_mapping, _iter_raw_data(job_id, _WORK_ROW_SCAN_BATCH)
        )

        failed = 0
        async for batch in _iter_work_row_batches(job_id, _WORK_ROW_SCAN_BATCH):
            for w in batch:
                _payload, err = _build_row(w["raw_data"], column_mapping, columns_by_name, valid_by_field, null_on_empty, import_type)
                if err is not None:
                    await arc.relay.save("_data_import_row", {"id": w["id"], "status": "failed", "error": err}, new_transaction=True)
                    failed += 1

        await arc.relay.save(
            JOB_TABLE,
            {
                "id": job_id,
                "status": "PendingReview",
                "stats": {"total": total, "succeeded": 0, "failed": failed},
            }, new_transaction=True,
        )
    except Exception as exc:  # noqa: BLE001 - a background job must record its own failure, never crash silently
        logger.error(f"import job {job_id} staging failed: {exc}")
        await arc.relay.save(
            JOB_TABLE, {"id": job_id, "status": "Failed", "error": str(exc), "finished_at": arc.tz.utcnow()}, new_transaction=True
        )


async def _run_import_commit(job_id: str) -> None:
    """PendingReview -> Running -> a terminal status. Also what a resumed
    run (admin.api.data_import_api.resume_import) re-enters directly."""
    job = await arc.relay.get(JOB_TABLE, job_id, arc.relay.all_columns(JOB_TABLE))
    if job is None:
        logger.error(f"import job {job_id} vanished before commit could run")
        return
    if await _refuse_protected_table(job):
        return

    try:
        schema = arc.pgdb.schema(job["table"])
        columns_by_name = schema.columns_by_name
        settings = job["settings"]
        column_mapping: dict[str, str] = settings["column_mapping"]
        match_on = settings.get("match_on") or None
        import_type = settings.get("import_type", "upsert")
        null_on_empty = bool(settings.get("null_on_empty", False))
        allow_insert, allow_update = _WRITE_MODE[import_type]

        valid_by_field = await _resolve_references(
            schema, column_mapping, _iter_raw_data(job_id, _WORK_ROW_SCAN_BATCH)
        )

        # A resumed run's work queue only holds pending/failed rows — a
        # row that already succeeded on an earlier run isn't reprocessed,
        # so it isn't recounted by the loop below either. Seeded from the
        # job's own last-flushed stats rather than counting real "success"
        # rows in _data_import_row (the row table's own succeeded count
        # would undercount, per this design's whole point: a row is
        # deleted the moment it's marked success, so no evidence survives
        # to count later — see each success site below). flush_progress's
        # existing cadence (every _PROGRESS_EVERY_ROWS rows or
        # _PROGRESS_EVERY_SECONDS) bounds how stale this can be on a
        # resume after a crash: at most one partial flush interval's
        # worth of successes undercounted in the job's own stats — the
        # actual target-table writes and dedup are unaffected either way,
        # since a deleted-and-succeeded row is never re-picked-up by
        # _iter_work_row_batches regardless of what the stats say.
        succeeded = job["stats"]["succeeded"] if job.get("stats") else 0
        failed = 0
        total = job["stats"]["total"] if job.get("stats") else None
        last_progress_at = time.monotonic()

        async def flush_progress(force: bool = False) -> None:
            nonlocal last_progress_at
            now = time.monotonic()
            if force or (succeeded + failed) % _PROGRESS_EVERY_ROWS == 0 or now - last_progress_at >= _PROGRESS_EVERY_SECONDS:
                await arc.relay.save(
                    JOB_TABLE,
                    {"id": job_id, "stats": {"total": total, "succeeded": succeeded, "failed": failed}}, new_transaction=True,
                )
                last_progress_at = now

        if settings["on_error"] == "abort":
            # Pre-flight: every unresolved REFERENCE must be known BEFORE
            # touching save_many at all — a downstream FK-constraint DB
            # error would be a much worse message, and the whole point of
            # "abort" is nothing gets written if anything's wrong. Streamed
            # via _iter_work_row_batches rather than a materialized
            # `work_rows` list — `preflight_errors` itself still IS a
            # plain list, but its size is bounded by how many rows are
            # actually WRONG, not by the total row count, so holding it
            # is a reasonable, much smaller footprint than the row queue
            # it was found within.
            preflight_errors: list[tuple[dict, str]] = []
            async for batch in _iter_work_row_batches(job_id, _WORK_ROW_SCAN_BATCH):
                for w in batch:
                    _payload, err = _build_row(w["raw_data"], column_mapping, columns_by_name, valid_by_field, null_on_empty, import_type)
                    if err is not None:
                        preflight_errors.append((w, err))

            if preflight_errors:
                for w, err in preflight_errors:
                    await arc.relay.save("_data_import_row", {"id": w["id"], "status": "failed", "error": err}, new_transaction=True)
                failed = len(preflight_errors)
                await flush_progress(force=True)
                await arc.relay.save(
                    JOB_TABLE,
                    {
                        "id": job_id,
                        "status": "Failed",
                        "error": f"{len(preflight_errors)} row(s) failed to resolve — nothing was written",
                        "finished_at": arc.tz.utcnow(),
                    }, new_transaction=True,
                )
                return

            # Second pass, same rows, same order (row_number, unchanged
            # since the preflight pass above never wrote anything) — the
            # preflight pass already proved every row builds cleanly, so
            # rebuilding here (cheap, pure in-memory work, no I/O) instead
            # of holding onto `built` from pass one is what keeps this
            # bounded to _ABORT_CHUNK rows in memory at a time rather than
            # the whole job's queue.
            async for chunk in _iter_work_row_batches(job_id, _ABORT_CHUNK):
                payloads = [
                    _build_row(w["raw_data"], column_mapping, columns_by_name, valid_by_field, null_on_empty, import_type)[0]
                    for w in chunk
                ]
                try:
                    await arc.relay.save_many(
                        job["table"], payloads, match_on=match_on, allow_insert=allow_insert, allow_update=allow_update, new_transaction=True  # type: ignore  # job["table"] is resolved at runtime, not a literal
                    )
                except Exception as exc:  # noqa: BLE001 - recorded on every row in this chunk, then re-raised path below
                    for w in chunk:
                        await arc.relay.save(
                            "_data_import_row", {"id": w["id"], "status": "failed", "error": str(exc)}, new_transaction=True
                        )
                    failed += len(chunk)
                    await flush_progress(force=True)
                    await arc.relay.save(
                        JOB_TABLE,
                        {
                            "id": job_id,
                            "status": "Failed",
                            "error": f"batch commit failed: {exc}",
                            "finished_at": arc.tz.utcnow(),
                        }, new_transaction=True,
                    )
                    return
                # save_many()'s return is [*inserts, *updates] in that
                # relative order — NOT input order — and a match_on that
                # fans out turns one input row into several updates, so
                # there's no safe way to zip its result back to `chunk`
                # positionally. Record success without resolved_row_id
                # rather than risk attaching the wrong id to a row.
                await arc.relay.save_many(
                    "_data_import_row", [{"id": w["id"], "status": "success", "error": None} for w in chunk], new_transaction=True
                )
                # A successful row's own staging record has no further
                # purpose — only failed rows need to stick around for the
                # error review UI and Resume (2026-08-26 design: preserve
                # just the failures out of a large import, not every row
                # that already wrote cleanly). The "mark success" write
                # above still happens first and stays durable regardless
                # of whether this delete lands, so a crash between the two
                # only ever leaves a harmless orphaned success row behind.
                await arc.relay.delete_many("_data_import_row", [w["id"] for w in chunk], new_transaction=True)
                succeeded += len(chunk)
                await flush_progress()

        else:  # "skip"
            async for batch in _iter_work_row_batches(job_id, _SKIP_OPTIMISTIC_BATCH):
                built = []
                batch_errors: list[tuple[dict, str]] = []
                for w in batch:
                    payload, err = _build_row(w["raw_data"], column_mapping, columns_by_name, valid_by_field, null_on_empty, import_type)
                    if err is not None:
                        batch_errors.append((w, err))
                    else:
                        built.append((payload, w))

                for w, err in batch_errors:
                    await arc.relay.save("_data_import_row", {"id": w["id"], "status": "failed", "error": err}, new_transaction=True)
                failed += len(batch_errors)

                if built:
                    try:
                        await arc.relay.save_many(
                            job["table"],
                            [p for p, _w in built],
                            match_on=match_on,
                            allow_insert=allow_insert,
                            allow_update=allow_update, new_transaction=True,
                        )
                    except Exception:
                        # Optimistic batch had a bad row somewhere in it —
                        # fall back to one-at-a-time for just this batch,
                        # so the OTHER rows in it (which were actually
                        # fine) don't get punished for the one that wasn't.
                        # arc.relay.save() (unlike save_many()) returns
                        # exactly one row for exactly one call, so
                        # resolved_row_id is safe to record here.
                        #
                        # Only the target-table write itself is inside the
                        # try — marking "success" and deleting the staging
                        # row happen unconditionally once that write is
                        # confirmed, so neither can be mistaken for a row
                        # failure the way nesting them inside the same
                        # try/except used to risk.
                        for payload, w in built:
                            try:
                                result_row = await arc.relay.save(
                                    job["table"], payload, match_on=match_on, allow_insert=allow_insert, allow_update=allow_update, new_transaction=True
                                )
                            except Exception as row_exc:  # noqa: BLE001 - this row's own failure, recorded and skipped
                                await arc.relay.save(
                                    "_data_import_row", {"id": w["id"], "status": "failed", "error": str(row_exc)}, new_transaction=True
                                )
                                failed += 1
                                continue
                            await arc.relay.save(
                                "_data_import_row",
                                {"id": w["id"], "status": "success", "resolved_row_id": result_row["id"], "error": None}, new_transaction=True,
                            )
                            await arc.relay.delete("_data_import_row", w["id"], new_transaction=True)
                            succeeded += 1
                    else:
                        # Same non-positional-return caveat as abort-mode
                        # above — mark success without resolved_row_id.
                        await arc.relay.save_many(
                            "_data_import_row", [{"id": w["id"], "status": "success", "error": None} for _p, w in built], new_transaction=True
                        )
                        await arc.relay.delete_many("_data_import_row", [w["id"] for _p, w in built], new_transaction=True)
                        succeeded += len(built)
                await flush_progress()

        await flush_progress(force=True)
        final_status = "Completed" if failed == 0 else "CompletedWithErrors"
        await arc.relay.save(JOB_TABLE, {"id": job_id, "status": final_status, "finished_at": arc.tz.utcnow()}, new_transaction=True)
    except Exception as exc:  # noqa: BLE001 - a background job must record its own failure, never crash silently
        logger.error(f"import job {job_id} commit failed: {exc}")
        await arc.relay.save(
            JOB_TABLE, {"id": job_id, "status": "Failed", "error": str(exc), "finished_at": arc.tz.utcnow()}, new_transaction=True
        )
