"""
admin._impact
---------------
What a draft schema would do to the rows a table already holds — the facts the
Schema Builder's migration review shows next to each operation ("12 rows are
empty and the new NOT NULL would fail", "3 values are longer than 20").

Pure: this module builds SQL text and bind parameters from two plain
structures and touches no database, so the API layer (api/schema_impact_api.py)
runs what it returns and the rules can be tested on their own.

Inputs
  registry  the table's migrated columns, rows of `_field_registry`
            (id, name, type, length, precision, scale, reqd, unique, options)
  draft     the draft schema's fields, as the builder holds them (dicts)

Fields are matched by their stable `id`. Every column name that reaches SQL
comes from `registry` (the live table), never from the draft; from the draft
only numbers (length, precision, scale), option strings and flags are used, and
all of them as bind parameters. So a hand-made request cannot choose an identifier.

Caveat, stated in the UI too: "won't convert" is judged with a text pattern
per target type, not by running the cast, so it is a close estimate and errs
toward flagging.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

#: Value patterns a text rendering of a column must match to be read as the target type.
CONVERT_PATTERNS: dict[str, str] = {
    "INT": r"^-?[0-9]+$",
    "BIGINT": r"^-?[0-9]+$",
    "FLOAT": r"^-?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$",
    "DECIMAL": r"^-?[0-9]+([.][0-9]+)?$",
    "DATE": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
    "DATETIME": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}([ T].*)?$",
    "BOOLEAN": r"^(true|false|t|f|0|1)$",
    "EMAIL": r"^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$",
    "UUID": r"^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$",
}
LENGTH_TYPES = frozenset({"STRING", "EMAIL", "PHONE", "SELECT"})
#: The longest text when a field sets none (pgdb.fields.DEFAULT_STRING_LENGTH).
DEFAULT_LENGTH = 255
NUMERIC_TYPES = frozenset({"INT", "BIGINT", "FLOAT", "DECIMAL"})
#: Most distinct values listed per SELECT column (a column of free text mislabelled SELECT stays bounded).
MAX_OPTION_VALUES = 200
MAX_EXAMPLES = 3


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _as_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value)
    return None


def length_limits(raw: Any) -> tuple[int | None, int | None]:
    """(shortest, longest) a draft's `length` asks for: a number is the longest; {"gte", "lte", "eq"} are rules
    (pgdb.fields.parse_length). What is not a usable number is left out: the file itself is refused elsewhere."""
    if not isinstance(raw, dict):
        return None, _as_int(raw)
    exact = _as_int(raw.get("eq"))
    if exact is not None:
        return exact, exact
    return _as_int(raw.get("gte")), _as_int(raw.get("lte"))


def parse_options(raw: Any) -> list[str]:
    """`_field_registry.options` is TEXT holding a JSON list (or NULL)."""
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(x) for x in raw]
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return []
    return [str(x) for x in value] if isinstance(value, list) else []


@dataclass
class Aggregate:
    """One `SELECT count(*), count(*) FILTER (...) ...` over the whole table."""

    selects: list[str] = field(default_factory=list)
    params: list[Any] = field(default_factory=list)
    #: (field id, metric) for each select after the leading total, in order
    keys: list[tuple[str, str]] = field(default_factory=list)

    def add(self, field_id: str, metric: str, condition: str, *params: Any) -> None:
        # condition uses {} for each bind parameter, numbered here
        numbered = [f"${len(self.params) + i + 1}" for i in range(len(params))]
        self.selects.append(f"count(*) FILTER (WHERE {condition.format(*numbered)})")
        self.params.extend(params)
        self.keys.append((field_id, metric))

    def sql(self, table: str) -> str:
        # Each column has a name of its own: arc.relay.sql gives a row as a dict, where two columns named "count" are one.
        columns = ", ".join(f"{select} AS n{i}" for i, select in enumerate(["count(*)", *self.selects]))
        return f"SELECT {columns} FROM {_quote(table)}"


@dataclass
class Plan:
    aggregate: Aggregate
    #: field ids whose duplicate count is wanted (a Unique flag was switched on)
    duplicate_fields: list[str]
    #: field ids whose per-value usage is wanted (SELECT columns)
    option_fields: list[str]
    #: live column name by field id, for the duplicate/option queries
    names: dict[str, str]
    #: unique_together groups to test: key -> live column names
    groups: dict[str, list[str]]


def build_plan(
    registry: list[dict],
    draft_fields: list[dict],
    draft_groups: list[dict] | None = None,
    scope_ids: set[str] | None = None,
) -> Plan:
    """`scope_ids` limits the facts to those live fields (a patch declares only some of a table's columns; the
    rest are not its to drop). None means the draft describes the whole table."""
    considered = registry if scope_ids is None else [r for r in registry if r["id"] in scope_ids]
    live = {r["id"]: r for r in considered}
    live_by_name = {r["name"]: r for r in registry}
    agg = Aggregate()
    duplicates: list[str] = []
    options: list[str] = []
    names: dict[str, str] = {}

    for r in considered:
        names[r["id"]] = r["name"]
        if r["type"] == "SELECT":
            options.append(r["id"])

    drafted = {f.get("id"): f for f in draft_fields if isinstance(f, dict)}

    for field_id, old in live.items():
        col = _quote(old["name"])
        text = f"{col}::text"
        new = drafted.get(field_id)
        if new is None:
            # dropped: how many rows hold a value that would be lost
            agg.add(field_id, "filled", f"{col} IS NOT NULL AND {text} <> ''")
            continue

        if bool(new.get("required")) and not old["reqd"]:
            agg.add(field_id, "blank", f"{col} IS NULL OR {text} = ''")

        if bool(new.get("unique")) and not old["unique"]:
            duplicates.append(field_id)

        new_type = new.get("type")
        if isinstance(new_type, str) and new_type != old["type"]:
            pattern = CONVERT_PATTERNS.get(new_type)
            if pattern:
                agg.add(field_id, "unconvertible", f"{col} IS NOT NULL AND {text} <> '' AND {text} !~ {{}}", pattern)
            if new_type == "SELECT":
                allowed = [str(o) for o in (new.get("options") or [])]
                agg.add(field_id, "outside_options", f"{col} IS NOT NULL AND {text} <> '' AND NOT ({text} = ANY({{}}::text[]))", allowed)

        # Compared against the type the column will have: a type change that
        # also shortens still needs the length check.
        target_type = new_type if isinstance(new_type, str) else old["type"]
        shortest, longest = length_limits(new.get("length"))
        new_length = longest or DEFAULT_LENGTH
        old_length = old["length"] or (DEFAULT_LENGTH if old["type"] in LENGTH_TYPES else 10**9)
        if target_type in ("STRING", "EMAIL", "PHONE") and (new_length < old_length or target_type != old["type"]):
            agg.add(field_id, "too_long", f"length({text}) > {{}}", new_length)
        # Counted for every draft that has a shortest length: _field_registry does not keep it, so whether it is new
        # cannot be told here. Such rows stop no migration; they are refused at their next edit.
        if shortest is not None and target_type in ("STRING", "EMAIL", "PHONE"):
            agg.add(field_id, "too_short", f"length({text}) < {{}}", shortest)

        if target_type == "DECIMAL" and old["type"] in NUMERIC_TYPES:
            scale = _as_int(new.get("scale"))
            precision = _as_int(new.get("precision"))
            if scale is not None and (old["scale"] is None or scale < old["scale"]):
                agg.add(field_id, "rounded", f"{col} IS NOT NULL AND {col}::numeric <> round({col}::numeric, {{}})", scale)
            if precision is not None and scale is not None and precision >= scale and (
                old["precision"] is None or precision < old["precision"] or scale > (old["scale"] or 0)
            ):
                agg.add(field_id, "overflow", f"{col} IS NOT NULL AND abs({col}::numeric) >= power(10::numeric, {{}})", precision - scale)

        if old["type"] == "REFERENCE":
            # Pointing it at another table orphans every id; whether the target
            # changed is for the caller to say (it holds the saved file), so
            # just report how many rows would be affected.
            agg.add(field_id, "filled", f"{col} IS NOT NULL")

    groups: dict[str, list[str]] = {}
    for group in draft_groups or []:
        key = group.get("key")
        cols = group.get("fields") or []
        if not isinstance(key, str) or not all(isinstance(c, str) and c in live_by_name for c in cols) or not cols:
            continue
        groups[key] = list(cols)

    return Plan(agg, duplicates, options, names, groups)


def duplicates_sql(table: str, columns: list[str]) -> tuple[str, str]:
    """(rows that share a value with another row, up to MAX_EXAMPLES such values) for `columns` taken together.

    Blank/NULL are not duplicates of each other, same as a UNIQUE index treats NULL.
    """
    cols = ", ".join(_quote(c) for c in columns)
    present = " AND ".join(f"{_quote(c)} IS NOT NULL AND {_quote(c)}::text <> ''" for c in columns)
    grouped = f"SELECT {cols}, count(*) AS n FROM {_quote(table)} WHERE {present} GROUP BY {cols} HAVING count(*) > 1"
    total = f"SELECT coalesce(sum(n), 0) AS total FROM ({grouped}) AS d"
    label = " || ' / ' || ".join(f"{_quote(c)}::text" for c in columns)
    examples = f"SELECT {label} AS v FROM ({grouped}) AS d ORDER BY n DESC LIMIT {MAX_EXAMPLES}"
    return total, examples


def option_usage_sql(table: str, column: str) -> str:
    return (
        f"SELECT {_quote(column)}::text AS v, count(*) AS n FROM {_quote(table)} "
        f"WHERE {_quote(column)} IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT {MAX_OPTION_VALUES}"
    )


def unconvertible_examples_sql(table: str, column: str) -> str:
    col = _quote(column)
    return (
        f"SELECT DISTINCT {col}::text AS v FROM {_quote(table)} "
        f"WHERE {col} IS NOT NULL AND {col}::text <> '' AND {col}::text !~ $1 LIMIT {MAX_EXAMPLES}"
    )


def too_long_examples_sql(table: str, column: str) -> str:
    col = _quote(column)
    return f"SELECT DISTINCT {col}::text AS v FROM {_quote(table)} WHERE length({col}::text) > $1 LIMIT {MAX_EXAMPLES}"


def too_short_examples_sql(table: str, column: str) -> str:
    return too_long_examples_sql(table, column).replace(" > $1", " < $1")
