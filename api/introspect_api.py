"""Plugin/table introspection — powers the Data Browser's and Schema
Builder's "pick a plugin, pick a table" flow. Read-only, no writes."""

import arc
from admin._dataops import PROTECTED_WRITE_TABLES, schema_or_throw
from admin._exclusions import filter_plugins
from admin._paths import require_known_plugin
from pgdb.migrate import schemas_by_table


def _parent_tables() -> dict[str, list[str]]:
    """A child schema never declares its own parents — only a parent's
    TABLE-typed field names the child (via `target`). So for every child
    table, its parents are resolved by scanning every OTHER schema's fields
    for a TABLE field whose target is that table: none yet, one, or several,
    sorted. Shared by list_table_meta and get_table_schema so both agree."""
    schemas = list(arc.pgdb.schemas())
    by_target = schemas_by_table(schemas)
    parents: dict[str, set[str]] = {}
    for s in schemas:
        for f in s.fields:
            if f.type == "TABLE" and f.target in by_target:
                parents.setdefault(by_target[f.target].table, set()).add(s.table)
    return {child: sorted(tables) for child, tables in parents.items()}


def _target_names() -> dict[str, str]:
    """{target: the schema file name it means}. The console finds a table by its file name."""
    return {target: s.source_path.stem for target, s in schemas_by_table(list(arc.pgdb.schemas())).items()}


def _field_to_dict(f, target_names: dict[str, str] | None = None) -> dict:
    return {
        "id": f.id,
        "name": f.name,
        "type": f.type,
        "required": f.required,
        "unique": f.unique,
        "primary_key": f.primary_key,
        "length": f.length,
        "min_length": f.min_length,
        "precision": f.precision,
        "scale": f.scale,
        "default": f.default,
        "auto_generate": f.auto_generate,
        "options": list(f.options) if f.options is not None else None,
        "target": (target_names or {}).get(f.target, f.target),
        "target_field": f.target_field,
        "is_column": f.is_column(),
        "list": f.list,
        "group": f.group,
    }


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_plugins(surface: str | None = None) -> list[str]:
    """`surface` ("data_browser" / "schema_builder") applies that surface's
    own exclusion list (admin._exclusions). Omitted -> every installed
    plugin, unfiltered."""
    return filter_plugins(arc.admin.list_installed_plugins(), surface)


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_table_meta(surface: str | None = None) -> list[dict]:
    """Every registered table with the metadata the Schema Builder's field
    pickers need.

    `name` is the schema file's name and `table` the table's own; they are the
    same for every file the Schema Builder makes (small letters, no spaces).
    An older or hand-made file may be called "Department". A `target` is given
    here as the file name, however the field spells it.

    Reads arc.pgdb.schemas() (what's declared in schema files) rather
    than _field_registry (what's been migrated): when authoring a schema
    you want to reference a table that exists on disk even if its first
    migration hasn't run yet — and _field_registry only ever knows the
    physical name, never the stem this needs.
    """
    schemas = list(arc.pgdb.schemas())
    parents = _parent_tables()
    target_names = _target_names()
    # One query for "which tables have been migrated", not one per table: a
    # table is in _field_registry only once its first migration has run.
    migrated = {r["table"] for r in await arc.relay.sql('SELECT DISTINCT "table" FROM "_field_registry"')}

    return [
        {
            "name": s.source_path.stem,
            "table": s.table,
            "plugin": s.plugin,
            "system": s.system,
            "child": s.child,
            "audit": s.audit,
            "parent_tables": parents.get(s.table, []) if s.child else [],
            # False while the schema file exists only on disk (not yet applied).
            "applied": s.table in migrated,
            # Rows cannot be written through the generic Data Browser (see admin._dataops).
            "read_only": s.table in PROTECTED_WRITE_TABLES or s.table.startswith("_audit_"),
            # Outgoing REFERENCE fields — enough to work out, for any table, which
            # other tables point at it, without fetching every schema.
            "references": [
                {"field": f.name, "target": target_names.get(f.target, f.target)}
                for f in s.fields
                if f.type == "REFERENCE" and f.target
            ],
        }
        for s in schemas
        if s.plugin not in _hidden(surface)
    ]


def _hidden(surface: str | None):
    from admin._exclusions import excluded_for

    return excluded_for(surface)


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_tables(plugin: str, surface: str | None = None) -> list[str]:
    require_known_plugin(plugin)
    if plugin in _hidden(surface):
        # Hidden for this surface — don't serve its tables even if the
        # plugin is named directly, so the exclusion can't be sidestepped
        # by a stale client or a hand-made request.
        return []
    rows = await arc.relay.sql(
        'SELECT DISTINCT "table" FROM "_field_registry" WHERE plugin = $1 ORDER BY "table"', plugin
    )
    return [r["table"] for r in rows]


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_table_schema(table: str) -> dict:
    schema = schema_or_throw(table)
    target_names = _target_names()
    parent_tables = _parent_tables().get(schema.table, []) if schema.child else []
    # The plugins that patch this table, in plugin-name order, each with the fields it adds and its own layout
    # breaks. Row Details shows a patch's fields in its own tab (its tab breaks) or in the shared Addons tab.
    patches = sorted((p for p in arc.pgdb.patches() if p.table == schema.table and p.plugin != schema.plugin), key=lambda p: p.plugin)
    declared_by = {f.id: p.plugin for p in patches for f in p.fields}
    return {
        "table": schema.table,
        "plugin": schema.plugin,
        "system": schema.system,
        "audit": schema.audit,
        "child": schema.child,
        "parent_tables": parent_tables,
        "fields": [{**_field_to_dict(f, target_names), "declared_by": declared_by.get(f.id, schema.plugin)} for f in schema.fields],
        # UI-only: how Row Details lays the table out (tabs, sections, columns), in file order;
        # [] when the schema file has no layout breaks. See pgdb.model._split_layout.
        "layout": list(getattr(schema, "layout", ())),
        "patches": [{"plugin": p.plugin, "fields": [f.name for f in p.fields], "layout": list(p.layout)} for p in patches],
        "system_fields": [_field_to_dict(f) for f in schema.system_fields],
        "indexes": schema.indexes,
    }
