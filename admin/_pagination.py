"""admin._pagination
--------------------
Shared cursor/keyset pagination for every list page in the admin console
(Data Browser, Execution Log, Files, Users, Roles, Sessions, Access Keys) —
one implementation instead of seven ad hoc ones.

Why cursor-based, and why here: an OFFSET-based page silently shifts under
an infinite-scroll UI the moment a row is inserted/deleted while scrolling
(the classic skipped-row/repeated-row bug) — a keyset cursor
(WHERE (sort_col, id) > (last_val, last_id)) never has that problem. relay's
own list()/list_page() only do OFFSET (relay/query.py's bounded filter DSL
has no tuple-comparison primitive), so this builds the one extra clause by
hand and reuses everything else: relay.query.parse_filters/render_where for
the caller's own `filters` dict (identical validation/operators the Query
Engine already gives every other caller — same cross-plugin exception
filer/filer/__init__.py's FieldResolver import already takes), arc.relay.sql()
for the actual parameterized query (the same raw-SQL escape hatch
audit_api.py/filer_admin_api.py already use), and admin._coerce.coerce_value
to turn the cursor's JSON-decoded sort value back into whatever real Python
type the column needs (a TIMESTAMPTZ column needs a real datetime, not a
string — same reason coerce_row/coerce_filters exist at all).

Known, documented trade-offs, not oversights:
  * Changing the sort resets the cursor to page 1: a cursor belongs to the
    exact list of sort columns it was made for. Matches how most real
    infinite-scroll UIs already behave (Gmail, Notion).
  * A page can be sorted by several columns (MAX_SORT_COLUMNS), each in its
    own direction. No index is created for a combination, so on a big table
    such a page sorts every matching row, as sorting by one unindexed column
    already does.

A NULLable sort column is handled: SQL's three-valued logic makes a plain
`>`/`<` comparison against NULL neither true nor false, so a keyset built
only from comparisons lost every row after the first NULL (an Execution Log
sorted by `finished_at` showed its first page and then nothing). The order is
therefore stated explicitly - NULLs last when ascending, first when
descending, which is Postgres's own default and so what the pages always
showed - and `keyset_predicate` below spells out what follows a row for each
of the four cases (ascending/descending x cursor value NULL/not NULL).
"""

from __future__ import annotations

import base64
import json
import re
from typing import Any

import arc
from relay import query as relay_query

from admin._coerce import coerce_value

_EXTRA_PARAM_RE = re.compile(r"\$(\d+)")

#: Defense in depth only — the admin UI itself never asks for more than a
#: few hundred rows per scroll-triggered page. Not user-configurable (no
#: settings key) since, unlike relay.list()'s own limit, nothing here is
#: reachable with limit=None-style "fetch everything" semantics anyway.
MAX_LIMIT = 500

#: How many columns one list can be sorted by (relay's own list() has the same bound in MAX_ORDER_FIELDS).
MAX_SORT_COLUMNS = 5

#: One sort column: (name, descending).
Sort = tuple[str, bool]


class PaginationError(ValueError):
    """`str(exc)` is for the log; the caller is told `public_message` (see gateway.errors)."""

    def __init__(self, message: str, *, public: str = "Invalid cursor.", code: str = "bad_cursor") -> None:
        super().__init__(message)
        self.public_message, self.http_status, self.http_code = public, 400, code

    pass


def _pk_name(schema: Any) -> str:
    """Same "declared primary_key field, else 'id'" lookup schema_api.py's
    own _validate_targets already uses — every normal/child table gets its
    'id' auto-injected, a "system": true table self-declares its own
    (always named 'id' in this codebase's own schemas, but never assumed)."""
    return next((f.name for f in schema.all_fields() if f.primary_key), "id")


def encode_cursor(sort_value: Any, row_id: Any) -> str:
    payload = json.dumps({"v": sort_value, "id": str(row_id)}, default=str)
    return base64.urlsafe_b64encode(payload.encode()).decode()


def decode_cursor(token: str) -> tuple[Any, str]:
    """Public (unlike encode_cursor's other half being an implementation
    detail nowhere else needs) — audit_api.py's own hand-rolled cursor
    reuses this directly: _audit_{plugin} tables are raw-SQL bootstrap
    structure with no TableSchema (see that module's own docstring), so
    they can never go through cursor_page() itself (which requires
    arc.pgdb.schema(table)), only its two small, schema-independent
    encode/decode primitives."""
    try:
        payload = json.loads(base64.urlsafe_b64decode(token.encode()).decode())
        return payload["v"], payload["id"]
    except Exception as exc:
        raise PaginationError(f"invalid pagination cursor: {token!r}") from exc


def parse_order_by(order_by: list[str] | None) -> list[Sort]:
    """`["-joined_on", "full_name"]` as [(column, descending), ...], in order of importance; the id when there is none.

    Checks the list itself (length, repeats). Whether each column exists is cursor_page's to say, or the caller's."""
    sorts = [(raw[1:], True) if raw.startswith("-") else (raw, False) for raw in order_by or []]
    if len(sorts) > MAX_SORT_COLUMNS:
        raise PaginationError(
            f"{len(sorts)} sort columns, more than {MAX_SORT_COLUMNS}",
            public=f"A list can be sorted by at most {MAX_SORT_COLUMNS} columns.",
            code="bad_order_by",
        )
    names = [name for name, _ in sorts]
    if len(set(names)) != len(names):
        raise PaginationError(
            f"repeated sort column in {names}", public="A column can be in the sort order only once.", code="bad_order_by"
        )
    return sorts or [("id", False)]


def _renumber(extra_where: str, offset: int) -> str:
    """extra_where is authored by its own caller with $1, $2, ... placeholders
    relative to its own extra_params, as if it were the only condition in the
    query — this shifts them to land right after the base filters' own
    params once the two are combined into one statement."""
    if offset == 0:
        return extra_where
    return _EXTRA_PARAM_RE.sub(lambda m: f"${int(m.group(1)) + offset}", extra_where)


def all_of(*parts: tuple[str, list[Any]]) -> tuple[str, list[Any]]:
    """Several extra_where conditions, each written with its own $1.. placeholders, as one (where, params)."""
    clauses: list[str] = []
    params: list[Any] = []
    for where, part_params in parts:
        if not where:
            continue
        clauses.append(f"({_renumber(where, len(params))})")
        params.extend(part_params)
    return " AND ".join(clauses), params


def split_id_sets(table: str, filters: dict | None) -> tuple[dict | None, tuple[str, list[Any]]]:
    """Takes `id in (...)` / `id not in (...)` out of `filters` and returns them as one extra clause instead.

    relay's own renderer needs the column's SQL type to cast the list, and the system `id` column has none it knows
    (REFERENCE_PK), so those two operators on `id` fail there with a KeyError (a 500). Every other operator on `id`,
    and `in` on any other column, is untouched. The Data Browser looks rows up by id this way to show a reference's
    name instead of a UUID. Returns (filters without them, (where, params)); the clause is ("", []) when there is none.
    `table` is a schema name the caller has already checked, never raw input."""
    cond = (filters or {}).get("id")
    if not isinstance(cond, dict):
        return filters, ("", [])
    sets = [(op, cond[op]) for op in ("in", "not_in") if op in cond]
    if not sets:
        return filters, ("", [])
    rest = {op: v for op, v in cond.items() if op not in ("in", "not_in")}
    kept = {k: v for k, v in (filters or {}).items() if k != "id"}
    if rest:
        kept["id"] = rest
    parts = [(f'"{table}"."id" {"= ANY" if op == "in" else "<> ALL"}($1::uuid[])', [list(v or [])]) for op, v in sets]
    return kept, all_of(*parts)


def one_of(*parts: tuple[str, list[Any]]) -> tuple[str, list[Any]]:
    """Several conditions, each written with its own $1.. placeholders, joined with OR as one (where, params)."""
    clauses: list[str] = []
    params: list[Any] = []
    for where, part_params in parts:
        if not where:
            continue
        clauses.append(f"({_renumber(where, len(params))})")
        params.extend(part_params)
    return " OR ".join(clauses), params


def keyset_predicate(
    sorts: list[Sort],
    pk: str,
    *,
    cursor_values: list[Any],
    cursor_id: Any,
    first_param: int,
) -> tuple[str, list[Any]]:
    """The WHERE condition that selects the rows AFTER a cursor, for a list
    ordered by each of `sorts` in turn and then by `pk` (in the last column's
    direction), with NULLs last when ascending and first when descending (what
    `ORDER BY` below states). `first_param` is the number of the first `$n`
    placeholder this may use; the returned list holds the parameters in that
    order.

    `cursor_values` are the cursor row's own values of `sorts`, None for a NULL.
    For one column ("tied" = the same value; the rows tied on it are ordered by
    the next column, and after the last column by id):

        direction   cursor row's value   rows that follow
        DESC        not NULL             smaller value, or tied and after it
                                         (the NULL rows came first, already shown)
        DESC        NULL                 the rest of the NULL rows,
                                         then every non-NULL row
        ASC         not NULL             larger value, or tied and after it,
                                         then every NULL row
        ASC         NULL                 the rest of the NULL rows
    """
    params: list[Any] = []

    def param(value: Any) -> str:
        params.append(value)
        return f"${first_param + len(params) - 1}"

    def after(i: int) -> str:
        if i == len(sorts):
            return f'"{pk}" {"<" if sorts[-1][1] else ">"} {param(cursor_id)}'
        (name, desc), value = sorts[i], cursor_values[i]
        col = f'"{name}"'
        if value is None:
            tied = f"{col} IS NULL AND {after(i + 1)}"
            return f"(({tied}) OR {col} IS NOT NULL)" if desc else f"({tied})"
        ref = param(value)
        clause = f"(({col} {'<' if desc else '>'} {ref}) OR ({col} = {ref} AND {after(i + 1)})"
        return clause + (")" if desc else f" OR {col} IS NULL)")

    return after(0), params


def _order_sql(sorts: list[Sort], pk: str) -> str:
    """The ORDER BY list of a page: each sort column, then `pk` in the last one's direction."""
    # NULLS placement is spelled out (it is Postgres's default for each
    # direction, so a b-tree index on the column still serves the sort and the
    # visible order is unchanged) because keyset_predicate depends on it.
    order = ", ".join(f'"{name}" {"DESC NULLS FIRST" if desc else "ASC NULLS LAST"}' for name, desc in sorts)
    return f'{order}, "{pk}" {"DESC" if sorts[-1][1] else "ASC"}'


async def sorted_ids(
    table: str, schema: Any, sorts: list[Sort], *, filters: dict[str, Any] | None = None, extra_where: str = "", extra_params: list[Any] = ()
) -> list[Any]:
    """The id of every row cursor_page would show for the same request, in the same order, from one query.

    For a caller that reads the whole list (an export): page after page, an order no index serves is sorted again for
    every page. `sorts` and `filters` are checked by the caller."""
    pk = _pk_name(schema)
    parsed, any_of = relay_query.parse_filters(schema, filters)
    where_sql, params = relay_query.render_where(table, parsed, any_of, arc.pgdb.ref_columns(), start=1)
    clauses = [where_sql] if where_sql else []
    if extra_where:
        clauses.append(_renumber(extra_where, len(params)))
        params = [*params, *extra_params]
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = await arc.relay.sql(f'SELECT array_agg("{pk}" ORDER BY {_order_sql(sorts, pk)}) AS ids FROM "{table}" {where}', *params)
    return rows[0]["ids"] or []


#: How many matching rows a capped count looks at before it stops (see cursor_page's `count_cap`).
COUNT_CAP = 10_000


def clamp_total(total: int | None, cap: int) -> tuple[int | None, bool]:
    """(total, capped) for a count taken with `count_cap=cap`, which counts at most cap + 1 rows: the number
    shown (never above `cap`) and whether more rows matched than that."""
    if total is None:
        return None, False
    return min(total, cap), total > cap


async def cursor_page(
    table: str,
    schema: Any,
    *,
    fields: list[str],
    filters: dict[str, Any] | None = None,
    order_by: Sort | list[Sort] = ("id", False),
    after: str | None = None,
    limit: int = 50,
    extra_where: str = "",
    extra_params: list[Any] = (),
    with_total: bool = True,
    count_cap: int | None = None,
) -> tuple[list[dict], str | None, int | None]:
    """Returns (rows, next_cursor, total).

    `order_by` is (column, is_desc), or a list of them in order of importance
    (parse_order_by makes one from a request), validated against the table's
    own schema. `after` is the opaque cursor string returned as
    `next_cursor` by the previous call, or None for the first page.
    `extra_where`/`extra_params` let a caller (Users/Roles/Sessions/Access
    Keys — Work Unit 4) bolt its own raw ILIKE-OR search condition onto the
    same query: write it with $1, $2, ... placeholders as if it were the
    only condition; this renumbers them automatically to fit alongside
    `filters`'s own params.

    `with_total=True` (default) matches every existing caller's own
    contract unchanged — the interactive list pages (Data Browser, Users,
    Jobs, ...) show a live total on every scroll-triggered page. Pass
    `with_total=False` to skip it: a keyset page is O(limit), but
    `count(*)` is O(matching rows) — the export job's own `while True`
    loop over `cursor_page` used to pay that full-table count on EVERY
    page and discard all but the first result (`if rows_total is None`),
    so a 1M-row export at 500/page meant 2000 sequential full-table
    counts. `total` comes back None when skipped — never a stale or
    guessed number.

    `count_cap` (default None: an exact count, as before) bounds the count: it
    stops after `count_cap + 1` matching rows (`SELECT count(*) FROM (SELECT 1
    ... LIMIT cap + 1)`), so `total` is at most `count_cap + 1`, and a value
    above `count_cap` means "more than that". `clamp_total()` turns it into the
    number to show and a "capped" flag. A free-text search cannot use an index
    (`ILIKE '%term%'`), so its exact count scans the whole table on every page:
    430 ms at 300,000 rows against 22 ms for a plain count (measured), growing
    linearly. A selective search that matches few rows still scans everything,
    the cap only bounds broad ones."""
    sorts = [order_by] if isinstance(order_by, tuple) else list(order_by)
    columns = schema.columns_by_name
    for sort_col, _ in sorts:
        if sort_col not in columns:
            raise PaginationError(
                f"unknown sort column '{sort_col}' on table '{table}'",
                public=f"Unknown column {sort_col[:64]!r}.",
                code="invalid_query",
            )
    # `fields` is interpolated straight into the SELECT column list below
    # (quoted identifiers, never a parameter) — validated here for the
    # same reason relay.query.build_select validates its own `fields`:
    # every CURRENT caller happens to pass an already-validated list, but
    # nothing enforced that as a contract, and this is the one place that
    # can actually check it against the schema.
    unknown = [f for f in fields if f not in columns]
    if unknown:
        raise PaginationError(
            f"unknown field(s) {unknown} on table '{table}'",
            public=f"Unknown column {', '.join(repr(str(f)[:64]) for f in unknown)}.",
            code="invalid_query",
        )
    pk = _pk_name(schema)
    ref_columns = arc.pgdb.ref_columns()
    limit = max(1, min(int(limit), MAX_LIMIT))

    parsed, any_of = relay_query.parse_filters(schema, filters)
    where_sql, params = relay_query.render_where(table, parsed, any_of, ref_columns, start=1)

    clauses = [where_sql] if where_sql else []
    if extra_where:
        clauses.append(_renumber(extra_where, len(params)))
        params = [*params, *extra_params]

    total = None
    if with_total:
        count_where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        if count_cap is not None:
            # an int interpolated, never a parameter of the caller's
            counted = await arc.relay.sql(
                f'SELECT count(*) AS total FROM (SELECT 1 FROM "{table}" {count_where} LIMIT {int(count_cap) + 1}) AS capped',
                *params,
            )
        else:
            counted = await arc.relay.sql(f'SELECT count(*) AS total FROM "{table}" {count_where}', *params)
        total = counted[0]["total"]

    page_clauses = list(clauses)
    page_params = list(params)
    if after is not None:
        raw_values, cursor_id = decode_cursor(after)
        # One sort column keeps the plain value it always had in the cursor; several are a list.
        cursor_values = [raw_values] if len(sorts) == 1 else raw_values
        if not isinstance(cursor_values, list) or len(cursor_values) != len(sorts):
            raise PaginationError("the cursor was made for another sort order")
        for i, ((sort_col, _), value) in enumerate(zip(sorts, cursor_values, strict=True)):
            if value is not None:
                # coerce_value reads "" as "cleared" (None); a real empty string
                # sort value is not a NULL, so it is kept as it is.
                coerced = coerce_value(columns[sort_col], value)
                cursor_values[i] = value if coerced is None else coerced
        # Ties on the sort columns are broken by pk, and NULLs have a defined place
        # in the order — no row is skipped or repeated across a page
        # boundary, whether or not the page ends on, or before, a NULL.
        keyset_sql, keyset_params = keyset_predicate(
            sorts,
            pk,
            cursor_values=cursor_values,
            cursor_id=cursor_id,
            first_param=len(page_params) + 1,
        )
        page_clauses.append(keyset_sql)
        page_params.extend(keyset_params)

    page_where = f"WHERE {' AND '.join(page_clauses)}" if page_clauses else ""
    # The sort columns and pk are always fetched (the cursor needs them off the last
    # row) even if the caller's own `fields` didn't ask for them — stripped
    # back out of each returned row below, so a caller only ever sees
    # exactly the columns it named, same "no accidental extra column"
    # contract relay.list()'s own `fields` already guarantees.
    query_fields = list(dict.fromkeys([*fields, *(name for name, _ in sorts), pk]))
    select_cols = ", ".join(f'"{c}"' for c in query_fields)
    sql = (
        f'SELECT {select_cols} FROM "{table}" {page_where} '
        f"ORDER BY {_order_sql(sorts, pk)} "
        f"LIMIT {limit + 1}"
    )
    fetched = await arc.relay.sql(sql, *page_params)

    has_more = len(fetched) > limit
    page_rows = fetched[:limit]
    next_cursor = None
    if has_more and page_rows:
        last = [page_rows[-1][name] for name, _ in sorts]
        next_cursor = encode_cursor(last[0] if len(last) == 1 else last, page_rows[-1][pk])
    out_rows = [{k: r[k] for k in fields} for r in page_rows]
    return out_rows, next_cursor, total
