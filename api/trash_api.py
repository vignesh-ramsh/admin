"""Trash — browse rows soft-deleted into `_trash` (pgdb/ddl.py's
arc_soft_delete_to_trash trigger) and restore them.

`_trash` is raw bootstrap DDL (docs/arc.MD §3.9), never a declared
TableSchema, so it's invisible to arc.pgdb.schema()/cursor_page() the
same way _audit_{plugin} tables are — see audit_api.py's own module
docstring for the identical situation. This hand-rolls cursor pagination
the same way, reusing only the schema-independent encode_cursor/
decode_cursor halves of admin._pagination.

Scoped to drop_type='Row' only — a 'Table'/'Column' trash entry (written
by pgdb.migrate on a destructive schema change, not by a row delete)
doesn't represent a single restorable document the way this page's
"preview the doc, click Restore" flow assumes; that's `arc pgdb trash
recover` CLI territory, not this page's.

Restore re-inserts the row into its original table AND hard-deletes the
trash entry in one step (rather than the CLI/test's own softer approach
of just stamping restored_at) — this page's own stated behavior: once
restored, it's just gone from Trash, not merely marked recovered."""

from __future__ import annotations

from datetime import datetime

import arc
from asyncpg.exceptions import ForeignKeyViolationError, UniqueViolationError
from pgdb.model import SchemaError

from admin._pagination import PaginationError, decode_cursor, encode_cursor

_DROP_TYPE = "Row"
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
        arc.relay.throw(f"{name} must be an ISO-8601 timestamp", status=400, code="bad_date")
    if parsed.tzinfo is None:
        arc.relay.throw(f"{name} needs a time zone", status=400, code="bad_date")
    return parsed


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_trash_tables() -> list[str]:
    """Distinct tables actually represented in trash right now — populates
    the list page's own "table" filter dropdown without guessing at names."""
    rows = await arc.relay.sql(
        'SELECT DISTINCT "table" FROM _trash WHERE drop_type = $1 AND restored_at IS NULL ORDER BY "table"',
        _DROP_TYPE,
    )
    return [r["table"] for r in rows]


#: What a deleted row is called in the list: the first of these its snapshot has a value for
#: (the same names the Data Browser prefers for a row's title), else null.
_LABEL_FIELDS = ("full_name", "name", "company", "title", "contact_name", "filename", "email")
_LABEL_SQL = "COALESCE(" + ", ".join(f"NULLIF(snapshot->>'{name}', '')" for name in _LABEL_FIELDS) + ")"


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_trash_rows(
    table: str | None = None,
    after: str | None = None,
    limit: int = 50,
    q: str | None = None,
    deleted_after: str | None = None,
    deleted_before: str | None = None,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total, retention_days}, same shape every
    other list endpoint in admin returns, plus how long a deleted row is kept (0: forever).
    `q` is free text over the table name, who deleted the row, when (as text, e.g. "2026-12-07"), the trash
    entry's id and the deleted row's own id. `deleted_after` (inclusive) and `deleted_before` (exclusive) bound
    when it was deleted, as ISO-8601 timestamps with a zone. id DESC alone (UUIDv7 is already
    chronological — see audit_api.list_audit_entries's own docstring for
    the full reasoning), newest-deleted first."""
    limit = int(limit)
    since = _instant(deleted_after, "deleted_after")
    until = _instant(deleted_before, "deleted_before")

    where = ["drop_type = $1", "restored_at IS NULL"]
    params: list = [_DROP_TYPE]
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

    count_where = f"WHERE {' AND '.join(where)}"
    total = await arc.relay.sql_val(f"SELECT count(*) FROM _trash {count_where}", *params)

    if after is not None:
        try:
            cursor_id, _ = decode_cursor(after)
        except PaginationError as exc:
            arc.relay.throw(str(exc), status=400, code="bad_cursor")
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
    row = await arc.relay.sql_one(
        'SELECT id, "table", drop_type, snapshot, deleted_by, deleted_at FROM _trash WHERE id = $1',
        trash_id,
    )
    if row is None:
        arc.relay.throw("no such trash entry", status=404, code="not_found")
    return {
        "id": str(row["id"]),
        "table": row["table"],
        "drop_type": row["drop_type"],
        "snapshot": row["snapshot"],
        "deleted_by": row["deleted_by"],
        "deleted_at": row["deleted_at"].isoformat(),
    }


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def restore_trash_row(trash_id: str) -> dict:
    trash_row = await arc.relay.sql_one(
        'SELECT id, "table", drop_type, snapshot FROM _trash WHERE id = $1', trash_id
    )
    if trash_row is None:
        arc.relay.throw("no such trash entry", status=404, code="not_found")
    if trash_row["drop_type"] != _DROP_TYPE:
        arc.relay.throw(
            f"this trash entry is a '{trash_row['drop_type']}' snapshot, not a single row — cannot restore here",
            status=409,
            code="not_a_row",
        )

    table = trash_row["table"]
    try:
        arc.pgdb.schema(table)
    except SchemaError:
        arc.relay.throw(f"'{table}' no longer exists — cannot restore into it", status=409, code="table_gone")

    try:
        inserted_id = await _reinsert(table, trash_row)
    except UniqueViolationError as exc:
        arc.relay.throw(
            f"another row in '{table}' already has the same value ({_detail(exc)}) — change or delete that row first",
            status=409,
            code="restore_conflict",
        )
    except ForeignKeyViolationError as exc:
        arc.relay.throw(
            f"it points at a row that no longer exists ({_detail(exc)}) — restore or recreate that row first",
            status=409,
            code="restore_reference_missing",
        )
    return {"id": str(inserted_id), "table": table}


def _detail(exc: Exception) -> str:
    """The database's own "Key (code)=(A1) already exists." without its trailing full stop."""
    return (getattr(exc, "detail", None) or "").rstrip(".") or "see the row's values"


async def _reinsert(table: str, trash_row: dict):
    async with arc.pgdb.acquire() as conn:
        async with conn.transaction():
            inserted_id = await conn.fetchval(
                f'INSERT INTO "{table}" SELECT * FROM jsonb_populate_record(null::"{table}", $1::jsonb) '
                f"ON CONFLICT (id) DO NOTHING RETURNING id",
                trash_row["snapshot"],
            )
            if inserted_id is None:
                arc.relay.throw(
                    f"a row with this id already exists in '{table}' — delete the conflicting row first, "
                    f"or restore manually",
                    status=409,
                    code="restore_conflict",
                )
            await conn.execute("DELETE FROM _trash WHERE id = $1", trash_row["id"])
    return inserted_id
