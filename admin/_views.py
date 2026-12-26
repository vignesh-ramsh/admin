"""
admin._views
--------------
What a Data Browser saved view is, and where the read-only ones come from.

A view's `query` is exactly the part of a `list_rows` call that describes WHAT
to look at, in `list_rows`' own formats, so a view can be handed straight back
to it:

    {"filters": {"status": {"in": ["Active"]}}, "search": ["pune"], "order_by": ["-joined_on"]}

Nothing about columns, widths or density is stored: those stay a per-browser
preference.

Built-in views are shipped by plugins as files, never as database rows, so they
cannot be edited or deleted and follow the plugin's code on every deploy:

    plugins/<plugin>/views/<SchemaFileStem>.json
    {"views": [{"name": "Open pipeline", "default": false, "query": {...}}]}

An invalid built-in view is skipped with a warning in the log rather than
breaking the table's whole view list.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any

import arc
from relay import query as relay_query

from admin._coerce import CoercionError, coerce_filters
from admin._pagination import PaginationError, parse_order_by
from admin._paths import plugin_dir

_logger = logging.getLogger("admin.views")

#: A view's `search` is a list of terms (list_rows' own shape); same bound.
MAX_SEARCH_TERMS = 10
MAX_NAME_LENGTH = 100
MAX_VIEWS_PER_OWNER_AND_TABLE = 50

_QUERY_KEYS = ("filters", "search", "order_by")


class ViewError(ValueError):
    """The query (or name) cannot be saved as a view; the message says why."""


def normalize_query(schema: Any, query: Any) -> dict:
    """Validates `query` against `schema` and returns only the three known keys, in canonical form.

    Everything is checked with the same code `list_rows` runs (type coercion,
    the Query Engine's own filter parser), so a view that saves is a view that
    loads. A column that is not in the table, an operator the Query Engine does
    not know, or a sort order list_rows would refuse raise ViewError.
    """
    if not isinstance(query, dict):
        raise ViewError("a view's query must be an object")
    unknown = set(query) - set(_QUERY_KEYS)
    if unknown:
        raise ViewError(f"unknown query key(s): {sorted(unknown)}; a view stores only {list(_QUERY_KEYS)}")

    filters = query.get("filters") or None
    if filters is not None:
        if not isinstance(filters, dict):
            raise ViewError("filters must be an object")
        if relay_query.ANY_OF_KEY in filters:
            # list_rows accepts OR groups, but the Data Browser's filter bar cannot show or edit one,
            # so a view that carried one would open as something other than what was saved.
            raise ViewError("OR groups are not supported in views yet")
        try:
            coerced = coerce_filters(schema, filters)
            relay_query.parse_filters(schema, coerced)
        except (CoercionError, relay_query.QueryError, arc.relay.QueryError) as exc:
            raise ViewError(f"filters: {exc}") from exc

    search = query.get("search") or []
    if not isinstance(search, list) or not all(isinstance(term, str) for term in search):
        raise ViewError("search must be a list of strings")
    search = [term.strip() for term in search if term.strip()]
    if len(search) > MAX_SEARCH_TERMS:
        raise ViewError(f"search supports at most {MAX_SEARCH_TERMS} terms, got {len(search)}")

    order_by = query.get("order_by") or []
    if not isinstance(order_by, list) or not all(isinstance(col, str) for col in order_by):
        raise ViewError("order_by must be a list of column names")
    if order_by:
        try:
            sorts = parse_order_by(order_by)
        except PaginationError as exc:
            raise ViewError(exc.public_message) from exc
        for column, _ in sorts:
            if column not in schema.columns_by_name:
                raise ViewError(f"order_by: unknown column '{column}'")

    return {"filters": filters, "search": search, "order_by": order_by}


def clean_name(name: Any) -> str:
    if not isinstance(name, str) or not name.strip():
        raise ViewError("a view needs a name")
    name = name.strip()
    if len(name) > MAX_NAME_LENGTH:
        raise ViewError(f"a view's name is at most {MAX_NAME_LENGTH} characters")
    return name


def stored_query(value: Any) -> dict:
    """The `query` column as a dict whichever way the driver hands a JSON column back."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {"filters": None, "search": [], "order_by": []}
    return value if isinstance(value, dict) else {"filters": None, "search": [], "order_by": []}


_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _slug(text: str) -> str:
    return _SLUG_RE.sub("-", text.lower()).strip("-") or "view"


def builtin_views(schema: Any) -> list[dict]:
    """The read-only views the table's own plugin ships (see the module docstring), in file order."""
    path = plugin_dir(schema.plugin) / "views" / f"{schema.source_path.stem}.json"
    if not path.is_file():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        entries = raw["views"]
        if not isinstance(entries, list):
            raise TypeError("'views' must be a list")
    except (OSError, ValueError, KeyError, TypeError) as exc:
        _logger.warning("built-in views file %s is unreadable: %s", path, exc)
        return []

    views: list[dict] = []
    seen: set[str] = set()
    for position, entry in enumerate(entries):
        try:
            name = clean_name(entry.get("name") if isinstance(entry, dict) else None)
            query = normalize_query(schema, entry.get("query") or {})
        except ViewError as exc:
            _logger.warning("built-in view #%d in %s skipped: %s", position, path, exc)
            continue
        view_id = f"builtin:{schema.plugin}:{schema.source_path.stem}:{_slug(name)}"
        if view_id in seen:
            _logger.warning("built-in view '%s' in %s skipped: duplicate name", name, path)
            continue
        seen.add(view_id)
        views.append(
            {
                "id": view_id,
                "name": name,
                "scope": "builtin",
                "owner": None,
                "query": query,
                "is_default": bool(entry.get("default")),
                "position": position,
                "editable": False,
            }
        )
    return views
