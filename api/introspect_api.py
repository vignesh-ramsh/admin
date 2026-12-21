"""Plugin/table introspection — powers the Data Browser's and Schema
Builder's "pick a plugin, pick a table" flow. Read-only, no writes."""

import arc
from pgdb.model import SchemaError

from admin._dataops import PROTECTED_WRITE_TABLES
from admin._exclusions import filter_plugins
from admin._paths import require_known_plugin


def _parent_tables_by_stem() -> dict[str, list[str]]:
    """A child schema never declares its own parents — only a parent's
    TABLE-typed field names the child (via `target` = the child's file
    stem). So for every child table, its parents are resolved by scanning
    every OTHER schema's fields for a TABLE field whose target matches
    that stem: none yet, one, or several, sorted. Shared by list_table_meta
    and get_table_schema so both surfaces agree."""
    by_stem: dict[str, set[str]] = {}
    for s in arc.pgdb.schemas():
        for f in s.fields:
            if f.type == "TABLE" and f.target:
                by_stem.setdefault(f.target, set()).add(s.table)
    return {stem: sorted(tables) for stem, tables in by_stem.items()}


def _field_to_dict(f) -> dict:
    return {
        "id": f.id,
        "name": f.name,
        "type": f.type,
        "required": f.required,
        "unique": f.unique,
        "primary_key": f.primary_key,
        "length": f.length,
        "precision": f.precision,
        "scale": f.scale,
        "default": f.default,
        "auto_generate": f.auto_generate,
        "options": list(f.options) if f.options is not None else None,
        "target": f.target,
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

    `name` is the schema FILE STEM ("Department") and is what a REFERENCE/
    TABLE field's `target` must be set to — pgdb.migrate
    .resolve_ref_targets resolves targets via `{source_path.stem: schema}`,
    so the physical table name ("department") does NOT resolve and raises a
    hard MigrationError on every query. `table` is the physical name, only
    for display and for looking a schema up by table elsewhere.

    Reads arc.pgdb.schemas() (what's declared in schema files) rather
    than _field_registry (what's been migrated): when authoring a schema
    you want to reference a table that exists on disk even if its first
    migration hasn't run yet — and _field_registry only ever knows the
    physical name, never the stem this needs.
    """
    schemas = list(arc.pgdb.schemas())
    parent_by_stem = _parent_tables_by_stem()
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
            "parent_tables": parent_by_stem.get(s.source_path.stem, []) if s.child else [],
            # False while the schema file exists only on disk (not yet applied).
            "applied": s.table in migrated,
            # Rows cannot be written through the generic Data Browser (see admin._dataops).
            "read_only": s.table in PROTECTED_WRITE_TABLES or s.table.startswith("_audit_"),
            # Outgoing REFERENCE fields — enough to work out, for any table, which
            # other tables point at it, without fetching every schema.
            "references": [
                {"field": f.name, "target": f.target}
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
    try:
        schema = arc.pgdb.schema(table)
    except SchemaError as exc:
        arc.relay.throw("Unknown table.", status=404, code="not_found")
    parent_tables = _parent_tables_by_stem().get(schema.source_path.stem, []) if schema.child else []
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
        "fields": [{**_field_to_dict(f), "declared_by": declared_by.get(f.id, schema.plugin)} for f in schema.fields],
        # UI-only: how Row Details lays the table out (tabs, sections, columns), in file order;
        # [] when the schema file has no layout breaks. See pgdb.model._split_layout.
        "layout": list(getattr(schema, "layout", ())),
        "patches": [{"plugin": p.plugin, "fields": [f.name for f in p.fields], "layout": list(p.layout)} for p in patches],
        "system_fields": [_field_to_dict(f) for f in schema.system_fields],
        "indexes": schema.indexes,
    }
