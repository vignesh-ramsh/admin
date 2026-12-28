"""
admin._dataops
----------------
Small helpers shared across every generic-table endpoint file (data_api.py,
data_import_api.py, data_export_api.py) — lifted out of data_api.py once a
second and third file needed the exact same "is this table safe to touch"
checks and error-translation, rather than each copying them.
"""

from __future__ import annotations

import logging

import arc
from pgdb.fields import to_table_name
from pgdb.model import SchemaError, UnknownTable
from pgdb.validation import ValidationError

from admin._pagination import PaginationError

PROTECTED_WRITE_TABLES = frozenset(
    {
        "_users",
        "_roles",
        "_sessions",
        "_access_keys",
        "_trash",
        "_field_registry",
        "_patch_history",
        # _job_log.payload is executable — a raw save_row() here is a second
        # way to reach the same arbitrary-dispatch surface
        # relay.background_jobs._dispatch_module_allowed now gates on the
        # run side; blocking the write here means a Superuser data-browser
        # slip can't even queue the attempt.
        "_job_log",
        # Both mint a real, usable credential the instant their token_hash
        # matches on a later request (a password-reset link, an
        # impersonation ticket) — a raw save_row() can set expires_at/
        # used_at/token_hash by hand and forge either one for any user.
        "_password_resets",
        "_impersonation_tickets",
        # The import job state machine. `_data_import_export_job.table` names the table the
        # commit phase writes to, and `.status` decides whether it may run — a raw save_row()
        # that hand-builds a PendingReview job (or a `_data_import_row`) would aim the commit
        # at a protected table, which only start_import's own check ever vetted. Only the
        # import/export endpoints and background jobs write these (via arc.relay directly).
        "_data_import_export_job",
        "_data_import_row",
        # Saved views are owned by the person who made them; views_api checks that on every write.
        "_table_views",
    }
)
READ_ERRORS = (SchemaError, ValidationError, arc.relay.QueryError, PaginationError)


_logger = logging.getLogger("arc.admin")


def friendly(exc: Exception):
    """A read or write the database or query engine refused becomes the caller's generic answer, with the
    full message in the log. Anything that does not say how to answer it is a fault: it is re-raised and
    the gateway answers 500."""
    public, status = getattr(exc, "public_message", None), getattr(exc, "http_status", None)
    if public and status:
        _logger.warning("admin refused a request: %s: %s", type(exc).__name__, exc)
        arc.relay.throw(public, status=status, code=exc.http_code, extra=getattr(exc, "http_extra", None) or None)
    if isinstance(exc, SchemaError):
        _logger.warning("admin refused a request: %s", exc)
        arc.relay.throw("The request is not valid.", status=400, code="bad_request")
    raise exc


def schema_or_throw(table: str):
    try:
        return arc.pgdb.schema(table)
    except UnknownTable as exc:
        _logger.warning("admin refused a request: %s", exc)
        arc.relay.throw(exc.public_message, status=exc.http_status, code=exc.http_code)


def require_not_protected(table: str) -> None:
    table = to_table_name(table)  # "_Users" is `_users` to every read and write, so it must be here too
    if table in PROTECTED_WRITE_TABLES:
        arc.relay.throw(
            f"'{table}' is managed through its own dedicated endpoints "
            f"(users/roles/sessions/access-keys) — not the generic data browser.",
            status=409,
            code="protected_table",
        )
    if table.startswith("_audit_"):
        arc.relay.throw(
            f"'{table}' is an audit trail, written only by its table's trigger — read-only here.",
            status=409,
            code="protected_table",
        )


async def load_filerfile_row_by_id(file_id) -> dict | None:
    """The `file` column on _data_import_export_job is a REFERENCE (the
    row's own UUID) — the inverse of load_filerfile_row below, which
    resolves the other direction (upload TOKEN -> row). Shared by the
    export status poll (data_jobs_api.get_data_job) and the import
    replace-file flow (data_import_api.replace_import_file), which both
    need to go from a stored REFERENCE id to the real filerfile row."""
    return await arc.relay.get("filerfile", file_id, arc.relay.all_columns("filerfile"))


async def load_filerfile_row(token: str) -> dict:
    """Resolve an upload TOKEN (what filerClient.ts's uploadFilerFile
    actually returns, e.g. "pri_xxx") to its full filerfile row — every
    caller needs the row's own `id` (the real UUID, for storing into a
    REFERENCE column) and its storage/storage_key to read the bytes back,
    neither of which the token alone gives you. 404s cleanly rather than
    letting a bad/foreign token surface as a confusing downstream error."""
    row = await arc.filer.get_file(token)
    if row is None:
        arc.relay.throw("Uploaded file not found.", status=404, code="not_found")
    return row


#: A delete this large is not offered an Undo, so its trash ids are not looked up.
UNDO_MAX_ROWS = 1000


async def trash_ids_for(table: str, ids: list[str]) -> dict[str, str]:
    """{deleted row id: its newest un-restored `_trash` id}, for the rows a delete has just moved to `_trash`.

    The soft delete is a database trigger, so the delete call itself cannot return these. Empty
    when `ids` is empty or longer than UNDO_MAX_ROWS."""
    if not ids or len(ids) > UNDO_MAX_ROWS:
        return {}
    rows = await arc.relay.sql(
        'SELECT DISTINCT ON (snapshot->>\'id\') snapshot->>\'id\' AS row_id, id FROM _trash '
        'WHERE "table" = $1 AND drop_type = \'Row\' AND restored_at IS NULL AND snapshot->>\'id\' = ANY($2::text[]) '
        "ORDER BY snapshot->>'id', id DESC",
        table,
        [str(i) for i in ids],
    )
    return {r["row_id"]: str(r["id"]) for r in rows}
