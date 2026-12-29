"""admin.jobs.data_import_job — the background work `start_import`/
`commit_import`/`resume_import` (admin/api/data_import_api.py) enqueue.
Deliberately NOT in api/ — same reasoning as data_export_job.py's own
module docstring.

Two separate phases, two separate entry points, because the job now
stops for a mandatory human checkpoint between them (2026-08-25 design):

  `_run_import_stage`  Queued -> PendingReview. Streams the uploaded file
                        once into _data_import_row (unchanged from the
                        original single-phase design), then a full
                        check (coercion, REFERENCE existence, and what a
                        save checks itself: _checker) of every staged row —
                        WITHOUT writing anything to the target table. Bad rows are marked
                        failed with their error; the job then stops and
                        waits for a human to either commit or replace the
                        file (admin/api/data_import_api.py's
                        replace_import_file, only valid in Queued/
                        PendingReview).

  `_run_import_commit`  PendingReview -> Running -> a terminal status.
                        The actual write pass, unchanged in spirit from
                        the original all-in-one job: batched writes via
                        arc.relay.save_many. job["settings"]["on_error"]
                        says what a bad row does: "skip" leaves it out and
                        keeps the rest, "abort" ("Stop at the first bad
                        row") writes the whole file or nothing. Also what a resumed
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

The job's own records (its status, its progress, which row failed) never wait for the end of the job: they have
`new_transaction=True`. With "skip" the rows don't either: they are written a batch at a time, each batch in one
transaction with taking it off the job's list (_write_batch), so the rows that did go in are kept and a large table's
rows are not locked for as long as the file takes. With "abort" all of them are one transaction (_write_all): that is
what makes it "all or nothing", also when the process dies half-way.
"""

from __future__ import annotations

import logging
import time
from typing import Any, AsyncIterator, Final

import arc
from pgdb.migrate import schemas_by_table
from pgdb.validation import ValidationError

from admin._coerce import CoercionError, coerce_value
from admin._dataops import require_not_protected
from admin._pagination import cursor_page
from admin.jobs._file_reading import read_all_rows
from admin.jobs.data_export_job import unquoted_cell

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
            value = unquoted_cell(raw.get(file_col_for[field_name]))
            if value not in (None, ""):
                distinct_by_field[field_name].add(str(value))

    schemas_by_target = schemas_by_table(arc.pgdb.schemas())
    valid_by_field: dict[str, set[str]] = {}
    for field_name in reference_fields:
        field = columns_by_name[field_name]
        target_schema = schemas_by_target.get(field.target)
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


#: Column types that hold text, whatever the file's cell holds.
_TEXT_TYPES = frozenset({"STRING", "TEXT", "EMAIL", "PHONE", "SELECT"})


def _as_text(value: Any) -> Any:
    """A spreadsheet's number or true/false as the text it shows there: Excel keeps a phone number or a code typed
    into a cell as a number, and a large one as 123456789012.0. Anything else is returned as it is."""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value) if isinstance(value, (int, float)) else value


async def _take(job_id: str, batch: list[tuple[dict, dict]]) -> list[tuple[dict, dict]]:
    """Takes the rows of `batch` ([(payload, staging row), ...]) off the job's list, and gives those that were still on
    it. Before they are written, in the same transaction: a second run of the same job waits for this one here, finds
    them gone, and leaves them alone."""
    taken = await arc.relay.sql(
        'DELETE FROM "_data_import_row" WHERE job = $1 AND id = ANY($2::uuid[]) RETURNING id',
        job_id,
        [w["id"] for _payload, w in batch],
    )
    ids = {str(row["id"]) for row in taken}
    return [(payload, w) for payload, w in batch if str(w["id"]) in ids]


async def _write_batch(job_id: str, batch: list[tuple[dict, dict]], write: Any) -> int:
    """`await write(payloads)` for the rows of `batch`, and take them off the job's list, as ONE transaction: a process
    that dies leaves a batch written and off the list, or neither, so running the job again neither writes a row twice
    nor reports one that went in as failed. Returns how many were written."""

    async def both() -> int:
        payloads = [payload for payload, _w in await _take(job_id, batch)]
        if payloads:
            await write(payloads)
        return len(payloads)

    return await arc.relay.run_in_transaction(both)


class _BadRow(Exception):
    """Ends _write_all: the staging row that can't be written, and why."""

    def __init__(self, row: dict, error: Exception) -> None:
        super().__init__(str(error))
        self.row = row


async def _write_all(job_id: str, batches: AsyncIterator[list[tuple[dict, dict]]], write: Any, progress: Any) -> int:
    """Writes every batch and takes it off the job's list, all as ONE transaction: every row goes in, or none does.
    Returns how many. `progress` is told after each batch how many are written so far.

    A batch that is refused is written again one row at a time, only to find out which row it is (a refused write is
    undone by itself, the transaction goes on): _BadRow, and with it nothing is written."""

    async def all_of_them() -> int:
        written = 0
        async for batch in batches:
            rows = await _take(job_id, batch)
            if rows:
                try:
                    await write([payload for payload, _w in rows])
                except Exception:
                    for payload, w in rows:
                        try:
                            await write([payload])
                        except Exception as exc:
                            raise _BadRow(w, exc) from exc
                    raise  # each one can be written, but not together
            written += len(rows)
            await progress(written)
        return written

    return await arc.relay.run_in_transaction(all_of_them)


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

    Coercion + REFERENCE existence only; _checker adds what a save checks
    itself. Neither checks whether an "update"/"upsert" row's match_on
    actually matches an existing target row, or whether a value that must
    be unique is: cheap to check up front is checked up front, the rest is
    caught at write time, surfaced exactly like any other write-time
    failure.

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
    it's cheap to check. The exceptions are a field with a default and a UUID with
    "auto_generate": the empty cell is left out of the row, so the database
    fills the value."""
    out: dict[str, Any] = {}
    for file_col, field_name in column_mapping.items():
        raw_value = unquoted_cell(raw_data.get(file_col))
        field = columns_by_name[field_name]
        is_empty = raw_value in (None, "")

        if is_empty and not null_on_empty:
            # A field with a default, or an auto-generated UUID, may be empty even when required: the database fills it.
            if field.required and not field.auto_generate and field.default is None and import_type != "update":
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
        if field.type in _TEXT_TYPES:
            raw_value = _as_text(raw_value)
        try:
            out[field_name] = coerce_value(field, raw_value)
        except CoercionError as exc:
            return None, str(exc)
    return out, None


def _checker(schema: Any, settings: dict[str, Any], valid_by_field: dict[str, set[str]]) -> Any:
    """The full check of one row before anything is written: `check(raw_data)` gives (payload, None), or (None, what is
    wrong with it). Used for the review and for the writing, so the review says what will happen.

    A table with a hook that runs before a save gets no more than _build_row: the hook may put right (or fill in) what
    is wrong in the file, so only the save itself can tell."""
    column_mapping: dict[str, str] = settings["column_mapping"]
    import_type = settings.get("import_type", "upsert")
    null_on_empty = bool(settings.get("null_on_empty", False))
    columns_by_name = schema.columns_by_name
    hooked = any(
        hook["table"] == schema.table
        and hook["event"] in ("validate", "before_save")
        and hook["handler"] != "_validate_file_fields"  # filer's, on every table with a file field: it changes nothing
        for hook in arc.relay.hooks()
    )

    def missing(payload: dict[str, Any]) -> str | None:
        for field in schema.fields:
            if not field.required or not field.is_column():
                continue
            filled_by_itself = field.auto_generate or field.default is not None
            if field.name in payload:
                if payload[field.name] is None and (import_type == "update" or not filled_by_itself):
                    return f"'{field.name}': required and empty in the source file"
            elif import_type == "insert" and not filled_by_itself:
                return f"'{field.name}': required, and no column of the file is mapped to it"
        return None

    def check(raw_data: dict[str, Any]) -> tuple[dict | None, str | None]:
        payload, error = _build_row(raw_data, column_mapping, columns_by_name, valid_by_field, null_on_empty, import_type)
        if payload is None or hooked:
            return payload, error
        if (error := missing(payload)) is None:
            try:
                arc.pgdb.check_values(schema.table, payload)
            except ValidationError as exc:
                error = str(exc)
        return (payload, None) if error is None else (None, error)

    return check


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
        settings = job["settings"]
        valid_by_field = await _resolve_references(
            schema, settings["column_mapping"], _iter_raw_data(job_id, _WORK_ROW_SCAN_BATCH)
        )
        check = _checker(schema, settings, valid_by_field)

        failed = 0
        async for batch in _iter_work_row_batches(job_id, _WORK_ROW_SCAN_BATCH):
            for w in batch:
                _payload, err = check(w["raw_data"])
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
        settings = job["settings"]
        match_on = settings.get("match_on") or None
        allow_insert, allow_update = _WRITE_MODE[settings.get("import_type", "upsert")]

        valid_by_field = await _resolve_references(
            schema, settings["column_mapping"], _iter_raw_data(job_id, _WORK_ROW_SCAN_BATCH)
        )
        check = _checker(schema, settings, valid_by_field)

        # A row leaves _data_import_row in the transaction that writes it, so what is no longer there went in:
        # on an earlier run of this job (a crash, a Retry), whatever its last saved progress says.
        waiting = await arc.relay.count("_data_import_row", {"job": job_id, "status": {"in": ["pending", "failed"]}})
        succeeded = max((job.get("stats") or {}).get("total") or 0, waiting) - waiting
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

        async def write_one(payloads: list[dict]) -> None:
            await arc.relay.save(
                job["table"], payloads[0], match_on=match_on, allow_insert=allow_insert, allow_update=allow_update  # type: ignore  # job["table"] is resolved at runtime, not a literal
            )

        async def write_many(payloads: list[dict]) -> None:
            await arc.relay.save_many(
                job["table"], payloads, match_on=match_on, allow_insert=allow_insert, allow_update=allow_update  # type: ignore  # job["table"] is resolved at runtime, not a literal
            )

        if settings["on_error"] == "abort":
            # Pre-flight: every bad row must be known BEFORE touching
            # save_many at all, so that all of them can be shown at once
            # and nothing is written and undone for them. Streamed
            # via _iter_work_row_batches rather than a materialized
            # `work_rows` list — `preflight_errors` itself still IS a
            # plain list, but its size is bounded by how many rows are
            # actually WRONG, not by the total row count, so holding it
            # is a reasonable, much smaller footprint than the row queue
            # it was found within.
            preflight_errors: list[tuple[dict, str]] = []
            async for batch in _iter_work_row_batches(job_id, _WORK_ROW_SCAN_BATCH):
                for w in batch:
                    _payload, err = check(w["raw_data"])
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
                        "error": f"{len(preflight_errors)} row(s) have a problem. Nothing was written.",
                        "finished_at": arc.tz.utcnow(),
                    }, new_transaction=True,
                )
                return

            # Second pass, same rows, same order (row_number, unchanged
            # since the preflight pass above never wrote anything) — the
            # preflight pass already proved every row builds cleanly, so
            # rebuilding here (cheap, pure in-memory work, no I/O) instead
            # of holding onto the payloads from pass one is what keeps this
            # bounded to one batch in memory at a time rather than the
            # whole job's queue.
            async def checked() -> AsyncIterator[list[tuple[dict, dict]]]:
                async for chunk in _iter_work_row_batches(job_id, _ABORT_CHUNK):
                    yield [(check(w["raw_data"])[0], w) for w in chunk]

            already = succeeded  # rows an older version of this job, which saved as it went, had written before it died

            async def progress(written: int) -> None:
                nonlocal succeeded
                succeeded = already + written
                await flush_progress()

            try:
                succeeded = already + await _write_all(job_id, checked(), write_many, progress)
            except Exception as exc:  # noqa: BLE001 - recorded on the row and the job
                succeeded = already
                why = str(exc)
                if isinstance(exc, _BadRow):
                    failed = 1
                    why = f"row {exc.row['row_number']}: {exc}"
                    await arc.relay.save("_data_import_row", {"id": exc.row["id"], "status": "failed", "error": str(exc)}, new_transaction=True)
                await flush_progress(force=True)
                await arc.relay.save(
                    JOB_TABLE,
                    {
                        "id": job_id,
                        "status": "Failed",
                        "error": f"Nothing was written: {why}" if not already else f"Stopped: {why}",
                        "finished_at": arc.tz.utcnow(),
                    }, new_transaction=True,
                )
                return

        else:  # "skip"
            async for batch in _iter_work_row_batches(job_id, _SKIP_OPTIMISTIC_BATCH):
                built = []
                batch_errors: list[tuple[dict, str]] = []
                for w in batch:
                    payload, err = check(w["raw_data"])
                    if err is not None:
                        batch_errors.append((w, err))
                    else:
                        built.append((payload, w))

                for w, err in batch_errors:
                    await arc.relay.save("_data_import_row", {"id": w["id"], "status": "failed", "error": err}, new_transaction=True)
                failed += len(batch_errors)

                if built:
                    try:
                        succeeded += await _write_batch(job_id, built, write_many)
                    except Exception:
                        # Optimistic batch had a bad row somewhere in it —
                        # fall back to one-at-a-time for just this batch,
                        # so the OTHER rows in it (which were actually
                        # fine) don't get punished for the one that wasn't.
                        for payload, w in built:
                            try:
                                succeeded += await _write_batch(job_id, [(payload, w)], write_one)
                            except Exception as row_exc:  # noqa: BLE001 - this row's own failure, recorded and skipped
                                await arc.relay.save(
                                    "_data_import_row", {"id": w["id"], "status": "failed", "error": str(row_exc)}, new_transaction=True
                                )
                                failed += 1
                await flush_progress()

        await flush_progress(force=True)
        final_status = "Completed" if failed == 0 else "CompletedWithErrors"
        await arc.relay.save(JOB_TABLE, {"id": job_id, "status": final_status, "finished_at": arc.tz.utcnow()}, new_transaction=True)
    except Exception as exc:  # noqa: BLE001 - a background job must record its own failure, never crash silently
        logger.error(f"import job {job_id} commit failed: {exc}")
        await arc.relay.save(
            JOB_TABLE, {"id": job_id, "status": "Failed", "error": str(exc), "finished_at": arc.tz.utcnow()}, new_transaction=True
        )
