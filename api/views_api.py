"""Saved views for the Data Browser: a named filter + search + sort per table.

Three kinds, one list: `builtin` (shipped by the table's plugin as a file, never
editable), `shared` (everyone sees it; only its owner changes it) and `personal`
(only its owner sees it). Stored in `_table_views` (schemas/_table_views.json);
the query format and the built-in files are described in admin/_views.py.

The default view is resolved here so every client agrees: the caller's own
default, else the table's shared default, else the plugin's built-in default,
else none (the client shows its own "All rows").
"""

from __future__ import annotations

from pgdb.validation import ValidationError

import arc

from admin._dataops import schema_or_throw
from admin._security import by_of
from admin._views import (
    MAX_VIEWS_PER_OWNER_AND_TABLE,
    ViewError,
    builtin_views,
    clean_name,
    normalize_query,
    stored_query,
)

_TABLE = "_table_views"
_FIELDS = ["id", "table", "name", "scope", "owner", "query", "is_default", "position"]
_SCOPES = ("personal", "shared")
#: One table's views are few (MAX_VIEWS_PER_OWNER_AND_TABLE per owner), so they are read whole. A number
#: here must stay under the project's `relay_list_max_limit` (100 by default in some projects), or every
#: call fails with a 500 -- which is how this used to read 500 and broke the Data Browser.
_READ_LIMIT = None


def _caller(identity) -> str:
    caller = by_of(identity)
    if not caller:
        arc.relay.throw("A signed-in user is required to manage views.", status=401, code="unauthorized")
    return caller


def _present(row: dict, caller: str) -> dict:
    return {
        "id": str(row["id"]),
        "name": row["name"],
        "scope": row["scope"],
        "owner": row["owner"],
        "query": stored_query(row["query"]),
        "is_default": bool(row["is_default"]),
        "position": row["position"],
        "editable": row["owner"] == caller,
    }


async def _visible_rows(table: str, caller: str) -> list[dict]:
    shared = await arc.relay.list(
        _TABLE, filters={"table": table, "scope": "shared"}, fields=_FIELDS, limit=_READ_LIMIT
    )
    personal = await arc.relay.list(
        _TABLE, filters={"table": table, "scope": "personal", "owner": caller}, fields=_FIELDS, limit=_READ_LIMIT
    )
    return sorted([*shared, *personal], key=lambda r: (r["position"], r["name"].lower()))


async def _owned_row(view_id: str, caller: str) -> dict:
    if view_id.startswith("builtin:"):
        arc.relay.throw("Built-in views cannot be changed.", status=409, code="builtin_view")
    row = await arc.relay.get(_TABLE, view_id, _FIELDS)
    if row is None:
        arc.relay.throw("View not found.", status=404, code="not_found")
    if row["owner"] != caller:
        arc.relay.throw("Only a view's owner can change it.", status=403, code="not_owner")
    return row


def _default_id(views: list[dict]) -> str | None:
    """Own default, else shared default, else the plugin's own. If a failed write ever left two, the first in
    list order wins, the same one every time."""
    for wanted in (
        lambda v: v["scope"] == "personal" and v["is_default"],
        lambda v: v["scope"] == "shared" and v["is_default"],
        lambda v: v["scope"] == "builtin" and v["is_default"],
    ):
        match = next((v for v in views if wanted(v)), None)
        if match:
            return match["id"]
    return None


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_views(table: str, identity=None) -> dict:
    """The views the caller sees on `table`: `{views: [...], default_id}`.

    Built-ins first (file order), then the caller's own and the shared ones by
    position. Each view is {id, name, scope, owner, query, is_default, position,
    editable}; `query` is {filters, search, order_by} in list_rows' own formats.
    """
    caller = _caller(identity)
    schema = schema_or_throw(table)
    table = schema.table
    rows = await _visible_rows(table, caller)
    views = [*builtin_views(schema), *(_present(r, caller) for r in rows)]
    return {"views": views, "default_id": _default_id(views)}


async def _other_default_patches(table: str, scope: str, caller: str, keep_id: str | None) -> list[dict]:
    """Patches that switch off the default flag of every view in this default's own set (the caller's personal
    views, or the table's shared ones) except `keep_id`."""
    filters: dict = {"table": table, "scope": scope, "is_default": True}
    if scope == "personal":
        filters["owner"] = caller
    others = await arc.relay.list(_TABLE, filters=filters, fields=["id"], limit=_READ_LIMIT)
    return [{"id": r["id"], "is_default": False} for r in others if str(r["id"]) != keep_id]


#: What the database's unique-name rule says when it refuses a save; any other validation message is not about the name.
_DUPLICATE_MARKERS = ("already exists", "must be unique")


def _throw_save_error(exc: ValidationError, *, name: str, scope: str) -> None:
    if any(marker in str(exc) for marker in _DUPLICATE_MARKERS):
        arc.relay.throw(
            f"There is already a {scope} view called '{name}' on this table.", status=409, code="duplicate_view_name"
        )
    arc.relay.throw(exc.public_message, status=exc.http_status, code=exc.http_code)


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def save_view(
    table: str,
    name: str,
    query: dict,
    scope: str = "personal",
    view_id: str | None = None,
    is_default: bool = False,
    identity=None,
) -> dict:
    """Creates a view (no `view_id`) or replaces one the caller owns (with `view_id`).

    `query` is validated with the same code list_rows runs, so a saved view always
    loads. `is_default` makes it the caller's default (personal) or the table's
    shared default (shared), clearing the previous one. A name is unique per
    table, scope and owner. Returns the saved view as list_views shows it.
    """
    caller = _caller(identity)
    if scope not in _SCOPES:
        arc.relay.throw(f"Scope must be one of {list(_SCOPES)}.", status=400, code="bad_scope")
    schema = schema_or_throw(table)
    table = schema.table
    try:
        name = clean_name(name)
        query = normalize_query(schema, query)
    except ViewError as exc:
        arc.relay.throw(str(exc), status=400, code="bad_view")

    existing = None
    if view_id:
        existing = await _owned_row(view_id, caller)
        if existing["table"] != table:
            arc.relay.throw("A view cannot move to another table.", status=400, code="bad_view")
        position = existing["position"]
    else:
        mine = await arc.relay.list(
            _TABLE, filters={"table": table, "owner": caller}, fields=["position"], limit=_READ_LIMIT
        )
        if len(mine) >= MAX_VIEWS_PER_OWNER_AND_TABLE:
            arc.relay.throw(
                f"At most {MAX_VIEWS_PER_OWNER_AND_TABLE} views per table.", status=409, code="too_many_views"
            )
        position = max((r["position"] for r in mine), default=-1) + 1

    data = {
        "table": table,
        "name": name,
        "scope": scope,
        "owner": caller,
        "query": query,
        "is_default": bool(is_default),
        "position": position,
    }
    try:
        if existing:
            # One write for the view and for switching off the old default: either both happen or neither.
            data["id"] = existing["id"]
            patches = await _other_default_patches(table, scope, caller, str(existing["id"])) if is_default else []
            await arc.relay.save_many(_TABLE, [data, *patches])
            return _present(data, caller)
        saved = await arc.relay.save(_TABLE, data)
    except ValidationError as exc:
        _throw_save_error(exc, name=name, scope=scope)

    # Two saves racing past the check above can both insert; whichever finds the table over its limit undoes its own.
    if len(await arc.relay.list(_TABLE, filters={"table": table, "owner": caller}, fields=["id"], limit=_READ_LIMIT)) > MAX_VIEWS_PER_OWNER_AND_TABLE:
        await arc.relay.delete(_TABLE, saved["id"])
        arc.relay.throw(f"At most {MAX_VIEWS_PER_OWNER_AND_TABLE} views per table.", status=409, code="too_many_views")
    if is_default:
        patches = await _other_default_patches(table, scope, caller, str(saved["id"]))
        if patches:
            await arc.relay.save_many(_TABLE, patches)
    return _present({**data, "id": saved["id"]}, caller)


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_default_view(table: str, view_id: str | None = None, identity=None) -> dict:
    """Makes `view_id` the caller's default on `table`; `None` clears the caller's own default.

    A shared view becomes the whole table's default only through save_view
    (is_default=true), because that is a decision about everyone's page.
    """
    caller = _caller(identity)
    table = schema_or_throw(table).table
    mine = await arc.relay.list(
        _TABLE,
        filters={"table": table, "scope": "personal", "owner": caller, "is_default": True},
        fields=["id"],
        limit=_READ_LIMIT,
    )
    patches = [{"id": r["id"], "is_default": False} for r in mine if str(r["id"]) != view_id]
    if view_id:
        row = await _owned_row(view_id, caller)
        if row["table"] != table or row["scope"] != "personal":
            arc.relay.throw("Only one of your own personal views can be your default.", status=400, code="bad_view")
        patches.append({"id": row["id"], "is_default": True})
    if patches:
        await arc.relay.save_many(_TABLE, patches)
    return {"ok": True, "default_id": view_id}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def reorder_views(table: str, view_ids: list[str], identity=None) -> dict:
    """Puts the caller's own views of `table` in the given order (others keep theirs)."""
    caller = _caller(identity)
    table = schema_or_throw(table).table
    owned = {
        str(r["id"]): r
        for r in await arc.relay.list(
            _TABLE, filters={"table": table, "owner": caller}, fields=["id"], limit=_READ_LIMIT
        )
    }
    unknown = [v for v in view_ids if v not in owned]
    if unknown:
        arc.relay.throw("Some views are not yours or do not exist.", status=404, code="not_found")
    patches = [{"id": owned[v]["id"], "position": index} for index, v in enumerate(view_ids)]
    if patches:
        await arc.relay.save_many(_TABLE, patches)
    return {"ok": True}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def delete_view(view_id: str, identity=None) -> dict:
    """Deletes a view the caller owns. Built-in views cannot be deleted."""
    caller = _caller(identity)
    row = await _owned_row(view_id, caller)
    await arc.relay.delete(_TABLE, row["id"])
    return {"ok": True}
