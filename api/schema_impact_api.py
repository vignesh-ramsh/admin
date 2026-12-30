"""What a draft schema would do to the data already in its table.

The Schema Builder's migration review needs more than the list of operations
`preview_migration_plan` returns: it needs to say, before anyone applies
anything, how many existing rows a new NOT NULL would reject, which values a
type change cannot convert, how many rows use each option, and so on. This
endpoint answers those with read-only queries against the live table. The
rules and SQL live in admin/_impact.py.
"""

from __future__ import annotations

import arc

from admin._dataops import schema_or_throw
from admin._impact import (
    CONVERT_PATTERNS,
    DEFAULT_LENGTH,
    build_plan,
    duplicates_sql,
    length_limits,
    option_usage_sql,
    too_long_examples_sql,
    too_short_examples_sql,
    unconvertible_examples_sql,
)

_MAX_DRAFT_FIELDS = 500
_MAX_DRAFT_GROUPS = 20


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def preview_schema_impact(table: str, content: dict, patch_removed: list[str] | None = None) -> dict:
    """Row-level facts about applying `content` (the draft schema file) to `table`.

    Fields are matched to the migrated columns by their stable `id`. Returns:

      {table, applied, row_count,
       fields: {<field id>: {name, option_usage?, filled?, blank?, duplicates?,
                             unconvertible?, outside_options?, too_long?, too_short?,
                             rounded?, overflow?, examples?}},
       unique_together: {<key>: {duplicates, examples}}}

    A metric appears only for a field the draft changes in the way that needs
    it (`blank` for a field made required, `filled` for a field dropped, ...),
    except `option_usage` ({value: rows}), listed for every SELECT column so the
    options editor can show it. A table not yet migrated has no rows to harm:
    `applied` is false and `fields` is empty. Read-only; nothing is changed.

    For a patch draft, pass `patch_removed` (ids of the patch's fields the draft drops; may be empty): only the
    patch's own fields are then judged, not the whole table.
    """
    schema = schema_or_throw(table)
    draft_fields = content.get("fields") if isinstance(content, dict) else None
    if not isinstance(draft_fields, list) or len(draft_fields) > _MAX_DRAFT_FIELDS:
        arc.relay.throw("content.fields must be a list of fields.", status=400, code="bad_schema")
    # Layout breaks (pgdb.model.is_break) are not fields: they change nothing in the table.
    draft_fields = [f for f in draft_fields if not (isinstance(f, dict) and "break" in f)]
    groups = content.get("unique_together") or []
    if not isinstance(groups, list) or len(groups) > _MAX_DRAFT_GROUPS:
        arc.relay.throw("content.unique_together must be a list.", status=400, code="bad_schema")

    registry = await arc.relay.sql(
        'SELECT id, name, type, length, precision, scale, reqd, "unique", ref_table, options '
        'FROM "_field_registry" WHERE "table" = $1',
        schema.table,
    )
    if not registry:
        return {"table": schema.table, "applied": False, "row_count": 0, "fields": {}, "unique_together": {}}

    live = [{**r} for r in registry]
    scope = None
    if patch_removed is not None:
        scope = {str(f.get("id")) for f in draft_fields if isinstance(f, dict)} | {str(i) for i in patch_removed}
    plan = build_plan(live, draft_fields, groups, scope)
    table_name = schema.table

    totals = await arc.relay.sql(plan.aggregate.sql(table_name), *plan.aggregate.params)
    row = list(totals[0].values()) if totals else [0]
    result: dict = {"table": table_name, "applied": True, "row_count": int(row[0]), "fields": {}, "unique_together": {}}
    fields: dict = result["fields"]

    def entry(field_id: str) -> dict:
        return fields.setdefault(field_id, {"name": plan.names[field_id]})

    for (field_id, metric), value in zip(plan.aggregate.keys, row[1:]):
        entry(field_id)[metric] = int(value)

    drafted = {f.get("id"): f for f in draft_fields if isinstance(f, dict)}

    for field_id in plan.option_fields:
        usage = await arc.relay.sql(option_usage_sql(table_name, plan.names[field_id]))
        entry(field_id)["option_usage"] = {r["v"]: int(r["n"]) for r in usage}

    for field_id in plan.duplicate_fields:
        total_sql, example_sql = duplicates_sql(table_name, [plan.names[field_id]])
        entry(field_id)["duplicates"] = int((await arc.relay.sql(total_sql))[0]["total"])
        if fields[field_id]["duplicates"]:
            entry(field_id).setdefault("examples", {})["duplicates"] = [r["v"] for r in await arc.relay.sql(example_sql)]

    for field_id, metrics in list(fields.items()):
        new = drafted.get(field_id) or {}
        if metrics.get("unconvertible"):
            pattern = CONVERT_PATTERNS[new["type"]]
            examples = await arc.relay.sql(unconvertible_examples_sql(table_name, plan.names[field_id]), pattern)
            metrics.setdefault("examples", {})["unconvertible"] = [r["v"] for r in examples]
        shortest, longest = length_limits(new.get("length"))
        for metric, build_sql, limit in (
            ("too_long", too_long_examples_sql, longest or DEFAULT_LENGTH),
            ("too_short", too_short_examples_sql, shortest),
        ):
            if metrics.get(metric):
                examples = await arc.relay.sql(build_sql(table_name, plan.names[field_id]), limit)
                metrics.setdefault("examples", {})[metric] = [r["v"] for r in examples]

    for key, columns in plan.groups.items():
        total_sql, example_sql = duplicates_sql(table_name, columns)
        duplicates = int((await arc.relay.sql(total_sql))[0]["total"])
        result["unique_together"][key] = {
            "duplicates": duplicates,
            "examples": [r["v"] for r in await arc.relay.sql(example_sql)] if duplicates else [],
        }

    return result
