"""Trash — browse rows soft-deleted into `_trash` (pgdb/ddl.py's
arc_soft_delete_to_trash trigger) and restore them.

`_trash` is raw bootstrap DDL (docs/arc.MD §3.9), never a declared
TableSchema, so it's invisible to arc.pgdb.schema()/cursor_page() the
same way _audit_{plugin} tables are — see audit_api.py's own module
docstring for the identical situation. This hand-rolls cursor pagination
the same way, reusing only the schema-independent encode_cursor/
decode_cursor halves of admin._pagination.

Lists every drop type: 'Row' (a row delete), 'Table' (one entry per row of a
table a schema change dropped) and 'Column' (a chunk of up to
pgdb.migrate.COLUMN_DROP_CHUNK_SIZE values of a dropped column). Only a 'Row'
is restored here; the other two are shown read-only and recovered with the
`arc pgdb trash recover` CLI, which knows how to put them back.

Restore re-inserts the row into its original table AND hard-deletes the
trash entry in one step (rather than the CLI/test's own softer approach
of just stamping restored_at) — this page's own stated behavior: once
restored, it's just gone from Trash, not merely marked recovered."""

from __future__ import annotations

import json
from datetime import datetime

import arc
from asyncpg.exceptions import ForeignKeyViolationError, UniqueViolationError
from pgdb.model import SchemaError

from admin._pagination import PaginationError, decode_cursor, encode_cursor

_DROP_TYPE = "Row"
#: Every drop_type pgdb writes; the list's filter takes one of these.
DROP_TYPES = ("Row", "Table", "Column")
#: How many of a Column entry's values get_trash_row sends (an entry holds up to 10,000).
COLUMN_SAMPLE = 100
#: relay's own setting: `_trash` rows deleted longer ago than this are purged, restored or not. 0 keeps them all.
RETENTION_KEY = "trash_retention_days"


def _retention_days() -> int:
    """How long a deleted row stays restorable; 0 when nothing ever purges (or the setting is unusable)."""
    try:
        return max(0, int(arc.settings.get(RETENTION_KEY) or 0))
    except (TypeError, ValueError):
        return 0


def _instant(value: str | None, name: str) -> datetime | None:
    """An ISO-8601 timestamp with a zone (the page sends the user's local day boundaries in UTC), or None."""
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        arc.relay.throw(f"{name} must be an ISO-8601 timestamp.", status=400, code="bad_date")
    if parsed.tzinfo is None:
        arc.relay.throw(f"{name} needs a time zone.", status=400, code="bad_date")
    return parsed


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_trash_tables() -> list[str]:
    """Distinct tables actually represented in trash right now (any drop type) — populates
    the list page's own "table" filter dropdown without guessing at names."""
    rows = await arc.relay.sql('SELECT DISTINCT "table" FROM _trash WHERE restored_at IS NULL ORDER BY "table"')
    return [r["table"] for r in rows]


#: What a deleted row is called in the list: the first of these its snapshot has a value for
#: (the same names the Data Browser prefers for a row's title), else null.
_LABEL_FIELDS = ("full_name", "name", "company", "title", "contact_name", "filename", "email")
_LABEL_SQL = "COALESCE(" + ", ".join(f"NULLIF(snapshot->>'{name}', '')" for name in _LABEL_FIELDS) + ")"


def _trash_where(
    table: str | None, q: str | None, deleted_after: str | None, deleted_before: str | None, drop_type: str | None
) -> tuple[list[str], list]:
    """The WHERE conditions and parameters for the list's own filter arguments. list_trash_rows and the bulk
    restore-by-filter chunks build their query from this, so what the list shows and what a bulk action reaches
    are one definition."""
    since = _instant(deleted_after, "deleted_after")
    until = _instant(deleted_before, "deleted_before")

    if drop_type and drop_type not in DROP_TYPES:
        arc.relay.throw(f"drop_type must be one of {', '.join(DROP_TYPES)}.", status=400, code="bad_drop_type")
    where = ["restored_at IS NULL"]
    params: list = []
    if drop_type:
        params.append(drop_type)
        where.append(f"drop_type = ${len(params)}")
    if table:
        params.append(table)
        where.append(f'"table" = ${len(params)}')
    if since is not None:
        params.append(since)
        where.append(f"deleted_at >= ${len(params)}")
    if until is not None:
        params.append(until)
        where.append(f"deleted_at < ${len(params)}")

    if q and q.strip():
        params.append(f"%{_escape_like(q.strip())}%")
        n = len(params)
        where.append(
            f"(\"table\" ILIKE ${n} ESCAPE '\\' OR deleted_by ILIKE ${n} ESCAPE '\\' OR deleted_at::text ILIKE ${n} ESCAPE '\\' "
            f"OR id::text ILIKE ${n} ESCAPE '\\' OR snapshot->>'id' ILIKE ${n} ESCAPE '\\')"
        )
    return where, params


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_trash_rows(
    table: str | None = None,
    after: str | None = None,
    limit: int = 50,
    q: str | None = None,
    deleted_after: str | None = None,
    deleted_before: str | None = None,
    drop_type: str | None = None,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total, retention_days}, same shape every
    other list endpoint in admin returns, plus how long a deleted row is kept (0: forever).
    `q` is free text over the table name, who deleted the row, when (as text, e.g. "2026-12-07"), the trash
    entry's id and the deleted row's own id. `deleted_after` (inclusive) and `deleted_before` (exclusive) bound
    when it was deleted, as ISO-8601 timestamps with a zone. `drop_type` is one of DROP_TYPES. id DESC alone (UUIDv7 is already
    chronological — see audit_api.list_audit_entries's own docstring for
    the full reasoning), newest-deleted first."""
    limit = int(limit)
    where, params = _trash_where(table, q, deleted_after, deleted_before, drop_type)

    count_where = f"WHERE {' AND '.join(where)}"
    total = (await arc.relay.sql(f"SELECT count(*) AS total FROM _trash {count_where}", *params))[0]["total"]

    if after is not None:
        try:
            cursor_id, _ = decode_cursor(after)
        except PaginationError as exc:
            arc.relay.throw(exc.public_message, status=400, code="bad_cursor")
        params.append(cursor_id)
        where.append(f"id < ${len(params)}")

    where_clause = f"WHERE {' AND '.join(where)}"
    params.append(limit + 1)
    query = (
        f'SELECT id, "table", drop_type, deleted_by, deleted_at, {_LABEL_SQL} AS label FROM _trash {where_clause} '
        f"ORDER BY id DESC LIMIT ${len(params)}"
    )
    fetched = await arc.relay.sql(query, *params)

    has_more = len(fetched) > limit
    page_rows = fetched[:limit]
    next_cursor = encode_cursor(page_rows[-1]["id"], page_rows[-1]["id"]) if has_more and page_rows else None
    shaped = [
        {
            "id": str(r["id"]),
            "table": r["table"],
            "drop_type": r["drop_type"],
            "deleted_by": r["deleted_by"],
            "deleted_at": r["deleted_at"].isoformat(),
            "label": r["label"],
        }
        for r in page_rows
    ]
    return {"rows": shaped, "next_cursor": next_cursor, "total": total, "retention_days": _retention_days()}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_trash_row(trash_id: str) -> dict:
    """One entry with its snapshot. A Column entry's snapshot is an array of {"_row_id", <column>} objects;
    only its first COLUMN_SAMPLE come back (sliced in the database), with `column` and `value_count`."""
    rows = await arc.relay.sql(
        'SELECT id, "table", drop_type, deleted_by, deleted_at, '
        "CASE WHEN drop_type = 'Column' AND jsonb_typeof(snapshot) = 'array' "
        f"THEN jsonb_path_query_array(snapshot, '$[0 to {COLUMN_SAMPLE - 1}]') ELSE snapshot END AS snapshot, "
        "CASE WHEN jsonb_typeof(snapshot) = 'array' THEN jsonb_array_length(snapshot) END AS value_count "
        "FROM _trash WHERE id = $1",
        trash_id,
    )
    row = rows[0] if rows else None
    if row is None:
        arc.relay.throw("Trash entry not found.", status=404, code="not_found")
    snapshot = row["snapshot"]
    if isinstance(snapshot, str):  # a connection without a jsonb codec hands back the text
        snapshot = json.loads(snapshot)
    out = {
        "id": str(row["id"]),
        "table": row["table"],
        "drop_type": row["drop_type"],
        "snapshot": snapshot,
        "deleted_by": row["deleted_by"],
        "deleted_at": row["deleted_at"].isoformat(),
    }
    if row["drop_type"] == "Column":
        sample = snapshot if isinstance(snapshot, list) else []
        first = sample[0] if sample and isinstance(sample[0], dict) else {}
        out["column"] = next((k for k in first if k != "_row_id"), None)
        out["value_count"] = row["value_count"] or 0
    return out


async def _restore_entry(trash_row: dict, identity) -> dict:
    """Put one trash entry's row back, refusing with the reason when it cannot be. `trash_row` carries id, table,
    drop_type and snapshot."""
    trash_id = trash_row["id"]
    if trash_row["drop_type"] != _DROP_TYPE:
        arc.relay.throw(
            f"A dropped {trash_row['drop_type'].lower()} is not restored here — use `arc pgdb trash recover {trash_id}`.",
            status=409,
            code="not_a_row",
        )

    table = trash_row["table"]
    try:
        arc.pgdb.schema(table)
    except SchemaError:
        arc.relay.throw(f"'{table}' no longer exists — cannot restore into it.", status=409, code="table_gone")

    try:
        inserted_id = await _reinsert(table, trash_row)
    except UniqueViolationError as exc:
        arc.relay.throw(
            f"Another row in '{table}' already has the same value ({_detail(exc)}) — change or delete that row first.",
            status=409,
            code="restore_conflict",
        )
    except ForeignKeyViolationError as exc:
        arc.relay.throw(
            f"It points at a row that no longer exists ({_detail(exc)}) — restore or recreate that row first.",
            status=409,
            code="restore_reference_missing",
        )
    await arc.pgdb.restored(table, [inserted_id])  # its files come back too
    return {"id": str(inserted_id), "table": table}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def restore_trash_row(trash_id: str, identity=None) -> dict:
    rows = await arc.relay.sql(
        'SELECT id, "table", drop_type, snapshot FROM _trash WHERE id = $1', trash_id
    )
    trash_row = rows[0] if rows else None
    if trash_row is None:
        arc.relay.throw("Trash entry not found.", status=404, code="not_found")
    return await _restore_entry(trash_row, identity)


#: Entries one bulk chunk may take: each goes through the same checks as a single restore.
_BULK_CHUNK_MAX = 100


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def restore_trash_by_filter(
    table: str | None = None,
    q: str | None = None,
    deleted_after: str | None = None,
    deleted_before: str | None = None,
    after: str | None = None,
    limit: int = 50,
    identity=None,
) -> dict:
    """One chunk of "restore every deleted row the list's filter matches" (the same filter arguments as
    list_trash_rows); the page calls it again with `next_cursor` until that is null. Returns
    {changed, skipped, first_error, next_cursor}.

    Only deleted ROWS are restored (a dropped table or column is recovered from the command line), whatever
    `drop_type` the list shows. Entries come newest first and the cursor follows their id, so one that cannot be
    restored (its parent row is gone, or another row now holds its unique value) is counted as `failed` and passed
    over, and restoring the rest still goes ahead. A restored entry leaves the list, which does not move the cursor."""
    limit = max(1, min(int(limit), _BULK_CHUNK_MAX))
    where, params = _trash_where(table, q, deleted_after, deleted_before, _DROP_TYPE)
    if after is not None:
        try:
            cursor_id, _ = decode_cursor(after)
        except PaginationError as exc:
            arc.relay.throw(exc.public_message, status=400, code="bad_cursor")
        params.append(cursor_id)
        where.append(f"id < ${len(params)}")
    params.append(limit + 1)
    fetched = await arc.relay.sql(
        f'SELECT id, "table", drop_type, snapshot FROM _trash WHERE {" AND ".join(where)} ORDER BY id DESC LIMIT ${len(params)}',
        *params,
    )
    page = fetched[:limit]
    next_cursor = encode_cursor(page[-1]["id"], page[-1]["id"]) if len(fetched) > limit and page else None
    changed = 0
    skipped = {"failed": 0}
    first_error: str | None = None
    for entry in page:
        try:
            await _restore_entry(entry, identity)
        except Exception as exc:  # one entry that cannot come back must not stop the rest of the chunk
            skipped["failed"] += 1
            first_error = first_error or str(getattr(exc, "detail", None) or exc)
            continue
        changed += 1
    return {"changed": changed, "skipped": skipped, "first_error": first_error, "next_cursor": next_cursor}


def _detail(exc: Exception) -> str:
    """The database's own "Key (code)=(A1) already exists." without its trailing full stop."""
    return (getattr(exc, "detail", None) or "").rstrip(".") or "see the row's values"


async def _reinsert(table: str, trash_row: dict):
    async with arc.pgdb.acquire() as conn:
        async with conn.transaction():
            # The table's audit trigger records an INSERT only when it is a restore, and by whom: told here,
            # for this transaction only (a new row is never recorded).
            await conn.execute(
                "SELECT set_config('arc.audit_event', 'restored', true), set_config('arc.audit_by', $1, true)",
                arc.relay.actor() or "",
            )
            inserted_id = await conn.fetchval(
                f'INSERT INTO "{table}" SELECT * FROM jsonb_populate_record(null::"{table}", $1::jsonb) '
                f"ON CONFLICT (id) DO NOTHING RETURNING id",
                trash_row["snapshot"],
            )
            if inserted_id is None:
                arc.relay.throw(
                    f"A row with this id already exists in '{table}' — delete the conflicting row first, "
                    f"or restore manually.",
                    status=409,
                    code="restore_conflict",
                )
            await conn.execute("DELETE FROM _trash WHERE id = $1", trash_row["id"])
    return inserted_id
