"""
Schema/patch builder.

Two distinct steps, deliberately never blurred together:

- SAVE writes the schema/patch JSON file to disk only — the same file a
  developer would hand-edit — and validates it (via pgdb's own
  load_schema_file/load_patch_file, already public) before committing.
  Never touches the database.
- APPLY NOW (`apply_schema_file`/`apply_patch_file`, below) runs a real,
  TABLE-SCOPED migration for just the one file being edited, immediately,
  against the live database — then reloads THAT ONE table's shape into
  this process's own in-memory pgdb registry (`arc.pgdb.
  reload_schema_file`) so the very next read/write in this process sees
  it, no restart needed here. Explicitly narrower than `arc pgdb
  migrate`: it never touches any other table, and — this phase's one
  deliberate, flagged limitation (2026-07-17) — it only reloads THIS
  server process; any other already-running Gateway worker, or a `arc
  lineup worker`/`scheduler` process, still serves the old shape until it
  is itself restarted (see reload_schema_file's own docstring). The
  original whole-plugin, "hand back the CLI command, restart everything"
  path (preview_migration_plan/get_migrate_command) is unchanged and
  still the only way to apply every pending change across every table/
  plugin at once, or to refresh other processes.
"""

import json
import logging
import tempfile
from pathlib import Path
from types import SimpleNamespace

import arc
from pgdb import migrate as psqldb_migrate
from pgdb.fields import to_table_name
from pgdb.model import (
    FieldError,
    SchemaError,
    load_patch_file,
    load_patches_dir,
    load_schema_file,
    load_schemas_dir,
    slugify_table_name,
)

from pgdb import SCHEMAS_REREAD_EVENT
from admin._dataops import PROTECTED_WRITE_TABLES
from admin._paths import PLUGINS_ROOT, patches_dir, require_plugin_dir, schema_file_path, schemas_dir


_logger = logging.getLogger("admin.schema")


def _read_json_files(directory) -> list[str]:
    if not directory.is_dir():
        return []
    return sorted(p.stem for p in directory.glob("*.json"))


# --------------------------------------------------------------------- #
# Cross-schema validation.
#
# pgdb's own load_schema_file validates ONE file in isolation. The rules
# that need every schema at once — does this REFERENCE's target resolve? is
# a TABLE target actually a child? is target_field really unique? — are only
# enforced later, at plan/migrate time (migrate.resolve_ref_targets /
# resolve_ref_columns). That is far too late: an unresolvable target written
# to disk makes resolve_ref_targets raise on EVERY relay read (ref_columns()
# is on the read path), which takes the whole application down at the next
# boot — login included. So admin re-checks those rules HERE, before the
# file is ever written. A bad value then simply cannot be persisted, whether
# it came from this UI, a hand-edited file, or a direct API call.
# --------------------------------------------------------------------- #


def _schemas_on_disk() -> list:
    """Every plugin's schema files as they are RIGHT NOW on disk — not
    arc.pgdb.schemas(), which is the boot-time cache and would miss a
    table authored earlier in this same session."""
    out = []
    for plugin_name in arc.admin.list_installed_plugins():
        directory = schemas_dir(plugin_name)
        if not directory.is_dir():
            continue
        try:
            out.extend(load_schemas_dir(directory, plugin=plugin_name))
        except (SchemaError, FieldError):
            # A broken file belonging to some OTHER plugin must not block
            # this save; it will surface on that plugin's own next save/plan.
            continue
    return out


def _patches_on_disk() -> list:
    out = []
    for plugin_name in arc.admin.list_installed_plugins():
        directory = patches_dir(plugin_name)
        if not directory.is_dir():
            continue
        try:
            out.extend(load_patches_dir(directory, plugin=plugin_name))
        except (SchemaError, FieldError):
            continue
    return out


def _validate_targets(candidate) -> None:
    # The candidate itself may be brand new (not yet on disk) and may
    # legitimately reference itself.
    others = psqldb_migrate.schemas_by_table([*_schemas_on_disk(), candidate])

    for f in candidate.fields:
        if f.type not in ("REFERENCE", "TABLE") or not f.target:
            continue

        target = others.get(f.target)
        if target is None:
            arc.relay.throw(
                f"Field '{f.name}': target '{f.target}' does not match any table.",
                status=400,
                code="invalid_target",
            )

        if f.type == "TABLE" and not target.child:
            arc.relay.throw(
                f"Field '{f.name}': TABLE target '{f.target}' is not a child table — "
                f'its schema must declare "child": true.',
                status=400,
                code="invalid_target",
            )

        if f.type == "REFERENCE" and f.target_field:
            pk = next((x.name for x in target.fields if x.primary_key), "id")
            allowed = {pk} | {x.name for x in target.fields if x.unique and x.is_column()}
            if f.target_field not in allowed:
                arc.relay.throw(
                    f"Field '{f.name}': target_field '{f.target_field}' is not unique on "
                    f"'{f.target}' — Postgres can only reference a unique column. "
                    f"Unique options: {sorted(allowed)}.",
                    status=400,
                    code="invalid_target_field",
                )


def _validate_one_link_per_child(candidate, plugin: str, stem: str, *, is_patch: bool) -> None:
    """A table can own a child table only once: two Child table fields of one table that point at the same child
    would list the same rows twice. The same rule pgdb.migrate enforces at plan time (_resolve_child_parents),
    answered here before the file is written. Another TABLE may point at the same child as well: a child table can
    have several parents, or none yet."""
    seen: dict[str, str] = {}  # child schema -> where this table already has a field for it
    for other in _schemas_on_disk():
        if other.table != candidate.table or (not is_patch and other.source_path.stem == stem and other.plugin == plugin):
            continue
        for f in other.child_fields():
            seen.setdefault(f.target, f"field '{f.name}' of schema '{other.source_path.stem}'")
    for other in _patches_on_disk():
        if other.table != candidate.table or (is_patch and other.source_path.stem == stem and other.plugin == plugin):
            continue
        for f in other.child_fields():
            seen.setdefault(f.target, f"field '{f.name}' of patch '{other.source_path.stem}' ({other.plugin})")
    for f in candidate.child_fields():
        if f.target in seen:
            arc.relay.throw(
                f"Field '{f.name}': table '{candidate.table}' already has a Child table field for '{f.target}' "
                f"({seen[f.target]}) — a table can own a child table only once. (Another table may point at "
                f"'{f.target}' too.).",
                status=400,
                code="duplicate_child_table",
            )
        seen[f.target] = f"field '{f.name}'"


def _validate_no_name_clash(candidate, plugin: str, stem: str, *, is_patch: bool) -> None:
    """A field NAME is a physical column. Two declarations of the same table
    using the same name with DIFFERENT field ids both try to create that
    column — it can never migrate. (A patch redeclaring the same ID is a
    legitimate rename/retype and is left alone.)"""
    table = candidate.table
    taken: dict[str, tuple[str, str]] = {}  # name -> (id, where)

    for other in _schemas_on_disk():
        if other.table != table:
            continue
        if not is_patch and other.source_path.stem == stem and other.plugin == plugin:
            continue  # the candidate's own previous version
        for f in other.fields:
            taken[f.name] = (f.id, f"schema '{other.source_path.stem}' ({other.plugin})")

    for other in _patches_on_disk():
        if other.table != table:
            continue
        if is_patch and other.source_path.stem == stem and other.plugin == plugin:
            continue  # the candidate's own previous version
        for f in other.fields:
            taken[f.name] = (f.id, f"patch '{other.source_path.stem}' ({other.plugin})")

    for f in candidate.fields:
        clash = taken.get(f.name)
        if clash and clash[0] != f.id:
            arc.relay.throw(
                f"Field '{f.name}' (id {f.id}) already exists on table '{table}', "
                f"declared as id {clash[0]} by {clash[1]}. Two declarations of the same "
                f"column can never migrate — rename this field, or reuse id {clash[0]}.",
                status=400,
                code="duplicate_field_name",
            )


def _require_plain_name(path: Path, schema) -> None:
    """A NEW file is named exactly like its table: small letters, digits and "_", no spaces. (A file that is already
    there keeps its name, whatever it is; Arc reads "Payment Entry.json" as the table payment_entry.)"""
    if path.stem == schema.table or path.stem in _read_json_files(path.parent):
        return
    arc.relay.throw(
        f"The name '{path.stem[:64]}' can't be used. Use small letters, digits and '_', with no spaces: '{schema.table}'.",
        status=400,
        code="invalid_name",
    )


def _validated_candidate(
    path: Path, content: dict, *, loader, plugin: str, is_patch: bool = False, temp_dir: Path | None = None
):
    """Loads and checks `content` as the file `path` would hold, without writing it. Throws a 4xx on any problem.

    Validates first, against a copy with the EXACT SAME FILENAME (not
    just directory) as the real target, then only writes the real file if
    that validation passes — a malformed edit never leaves a broken schema
    file in place.

    The table name is derived from the filename's STEM (pgdb.model.
    slugify_table_name), so the temp copy must keep path.name unchanged —
    it lives in a different (temporary) PARENT directory instead. An
    earlier version of this used path.with_suffix(".json.tmp"), which
    corrupted the stem Path.stem sees to "ScratchWidget.json" (only the
    LAST suffix, ".tmp", is stripped) — slugifying to a wrong table name
    ("..._json") that was caught before ever reaching a real migration,
    by testing preview_migration_plan against a real Postgres and noticing
    the previewed table name was wrong."""
    with tempfile.TemporaryDirectory(dir=temp_dir) as tmp_dir:
        tmp_path = Path(tmp_dir) / path.name
        tmp_path.write_text(json.dumps(content, indent=2))
        try:
            schema = loader(tmp_path, plugin=plugin)
        except (SchemaError, FieldError) as exc:
            arc.relay.throw(str(exc), status=400, code="invalid_schema")
        _require_plain_name(path, schema)
        # Rules that need every schema at once — see the block above. These
        # throw (4xx) rather than returning, so nothing is written on failure.
        if is_patch:
            # The same rule `arc pgdb plan/migrate` enforces (pgdb.migrate.refuse_patches_on_own_tables), answered here
            # before the file exists: a plugin changes the tables it owns in their schema files, never with a patch.
            try:
                psqldb_migrate.refuse_patches_on_own_tables(_schemas_on_disk(), [schema])
            except psqldb_migrate.MigrationError as exc:
                arc.relay.throw(str(exc), status=400, code="own_table_patch")
        _validate_targets(schema)
        _validate_one_link_per_child(schema, plugin, path.stem, is_patch=is_patch)
        _validate_no_name_clash(schema, plugin, path.stem, is_patch=is_patch)
    return schema


def _atomic_write_validated(
    path: Path, content: dict, *, loader, plugin: str, is_patch: bool = False
) -> dict:
    """Validates `content` (see _validated_candidate), and only then writes the real file — a malformed
    edit never leaves a broken schema file in place. The check runs in a temporary directory beside the
    target so the file keeps its exact name."""
    path.parent.mkdir(parents=True, exist_ok=True)
    schema = _validated_candidate(path, content, loader=loader, plugin=plugin, is_patch=is_patch, temp_dir=path.parent)
    path.write_text(json.dumps(content, indent=2))
    return schema


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_schema_files(plugin: str) -> dict:
    directory = require_plugin_dir(plugin)
    return {
        "schemas": _read_json_files(directory / "schemas"),
        "patches": _read_json_files(directory / "patches"),
    }


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_schema_file(plugin: str, name: str) -> dict:
    path = schema_file_path(plugin, name, kind="schemas")
    if not path.is_file():
        arc.relay.throw(
            f"No schema file '{name}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    return json.loads(path.read_text())


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_patch_file(plugin: str, name: str) -> dict:
    path = schema_file_path(plugin, name, kind="patches")
    if not path.is_file():
        arc.relay.throw(
            f"No patch file '{name}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    return json.loads(path.read_text())


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def save_schema_file(plugin: str, name: str, content: dict) -> dict:
    """Creates a NEW table declaration, or overwrites an existing one this
    plugin already owns — same file, same rules as hand-editing
    schemas/<name>.json. Disk only; run get_migrate_command afterward to
    see the real command that applies it."""
    path = schema_file_path(plugin, name, kind="schemas")
    schema = _atomic_write_validated(path, content, loader=load_schema_file, plugin=plugin)
    return {"ok": True, "path": str(path), "table": schema.table}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def save_patch_file(plugin: str, name: str, content: dict) -> dict:
    """Adds/modifies fields THIS plugin owns on a table (its own or
    another plugin's) — never creates the table itself (docs/arc.MD
    §3.9). Disk only, same validate-before-write guarantee as
    save_schema_file."""
    path = schema_file_path(plugin, name, kind="patches")
    schema = _atomic_write_validated(
        path, content, loader=load_patch_file, plugin=plugin, is_patch=True
    )
    return {"ok": True, "path": str(path), "table": schema.table}


def _fields_pointing_at(path: Path) -> list[str]:
    """`table.field` of every other schema file and patch with a REFERENCE or TABLE field that targets the schema
    file `path`. Such a target that resolves to nothing makes pgdb refuse every query at the next boot (see the
    block above), so the file may not be deleted while one exists."""
    names = {to_table_name(path.stem)} | {s.table for s in _schemas_on_disk() if s.source_path == path}
    found: list[str] = []
    for other in [*_schemas_on_disk(), *_patches_on_disk()]:
        if other.source_path == path:
            continue
        found += [f"{other.table}.{f.name}" for f in other.fields if f.type in ("REFERENCE", "TABLE") and f.target in names]
    return sorted(set(found))


def _forget_deleted_file(path: Path) -> None:
    """A schema or patch file is gone: this process stops serving it at once, and every other process on the server
    is told to read the files again. Without this the file was deleted but each running process kept its copy of
    the schema, so the Data Browser still listed the table and still took new rows for it until a restart. (Deleting
    a file changes nothing in the database, so the reload stamp other processes poll never moves.)"""
    arc.pgdb.forget_schema_file(path)
    try:
        arc.events.broadcast(SCHEMAS_REREAD_EVENT)
    except Exception:  # noqa: BLE001 — this process is already correct; the others catch up at the next reload
        _logger.warning("could not tell the other processes that %s was deleted; `arc reload` does", path.name, exc_info=True)


async def _what_stays_in_the_database(table: str) -> dict:
    """After a schema file is deleted its table is NOT dropped (`arc pgdb migrate --allow-drops` does that, saving the
    rows to the Trash first): whether it is still there and how many rows it holds, for the caller to say so."""
    try:
        registered = await arc.relay.sql('SELECT 1 AS n FROM "_field_registry" WHERE "table" = $1 LIMIT 1', table)
        if not registered:
            return {"in_database": False, "rows": 0}
        counted = await arc.relay.sql(f'SELECT count(*) AS n FROM "{table}"')
        return {"in_database": True, "rows": int(counted[0]["n"])}
    except Exception:  # noqa: BLE001 — a note for the caller, never a reason to fail the delete
        return {"in_database": None, "rows": None}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def delete_schema_file(plugin: str, name: str) -> dict:
    """Deletes the schema file. The table and its rows stay in the database until `arc pgdb migrate --allow-drops`;
    what this changes is that no process declares the table any more, so the Data Browser stops listing it and
    refuses rows for it, here and in every other running process. Refused while another schema or patch still has a
    REFERENCE or Child table field that points at it."""
    path = schema_file_path(plugin, name, kind="schemas")
    if not path.is_file():
        arc.relay.throw(
            f"No schema file '{name}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    refs = _fields_pointing_at(path)
    if refs:
        arc.relay.throw(
            f"Cannot delete '{name}': still referenced by {', '.join(refs)}. Remove those fields first.",
            status=409,
            code="still_referenced",
        )
    try:
        system = bool(json.loads(path.read_text()).get("system"))
    except (ValueError, AttributeError, OSError):
        system = False  # a file that cannot be read: the name alone decides the table
    table = slugify_table_name(path.stem, system=system)
    path.unlink()
    _forget_deleted_file(path)
    return {"ok": True, "table": table, **await _what_stays_in_the_database(table)}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def rename_schema_file(plugin: str, name: str, new_name: str, confirm: bool = False) -> dict:
    """Renames a table: the schema file AND the table in the database, data kept.

    `confirm=False` only checks the request and says what would happen (the
    UI shows that in its confirmation popup); `confirm=True` renames the file,
    renames the table (pgdb.migrate's renames, one transaction) and reloads this
    process's registry. The new schema file keeps the old file's content, so the
    table keeps its fields, indexes and audit setting; edit the file afterwards
    to change them. Refused while another schema or patch still points at the
    old name (a REFERENCE or child-table target), which would stop the
    application from booting."""
    old_path = schema_file_path(plugin, name, kind="schemas")
    new_path = schema_file_path(plugin, new_name, kind="schemas")
    if not old_path.is_file():
        arc.relay.throw(
            f"No schema file '{name}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    if new_path.exists():
        arc.relay.throw(
            f"A schema file named '{new_name}.json' already exists for plugin '{plugin}'.",
            status=409,
            code="conflict",
        )
    try:
        current = load_schema_file(old_path, plugin=plugin)
        new_table = slugify_table_name(new_name, system=current.system)
    except (SchemaError, FieldError) as exc:
        arc.relay.throw(str(exc), status=400, code="invalid_schema")
    if new_table == current.table:
        arc.relay.throw(
            f"'{new_name}' gives the same table name '{new_table}' — nothing to rename.",
            status=400,
            code="invalid_schema",
        )
    _require_plain_name(new_path, SimpleNamespace(table=new_table))
    pointing = sorted(
        f"{decl.source_path.name} ({decl.plugin}), field '{f.name}'"
        for decl in [*_schemas_on_disk(), *_patches_on_disk()]
        if decl.source_path != old_path
        for f in decl.fields
        if f.type in ("REFERENCE", "TABLE") and f.target in (to_table_name(name), current.table)
    )
    if pointing:
        arc.relay.throw(
            f"Cannot rename '{current.table}': these still point at it: {'; '.join(pointing)}. "
            f"Change their target first.",
            status=409,
            code="conflict",
        )
    result = {
        "ok": True,
        "renamed": False,
        "old_table": current.table,
        "new_table": new_table,
        "message": f'Rename table "{current.table}" to "{new_table}"? The data is kept.',
        "warnings": [],
    }
    if not confirm:
        return result

    async with arc.relay.lock(f"schema_apply:{current.table}"):
        old_path.rename(new_path)
        try:
            async with arc.pgdb.acquire() as conn, psqldb_migrate.migration_lock(conn):
                plan = await psqldb_migrate.build_plan(
                    conn,
                    _schemas_on_disk(),
                    _patches_on_disk(),
                    only_table=new_table,
                    renames={current.table: new_table},
                )
                reference = psqldb_migrate.migration_reference()
                await psqldb_migrate.apply_plan(conn, plan, reference=reference)
        except psqldb_migrate.MigrationError as exc:
            new_path.rename(old_path)
            arc.relay.throw(str(exc), status=400, code="migration_error")
        except Exception:
            new_path.rename(old_path)
            raise
    psqldb_migrate.write_migration_file(PLUGINS_ROOT / plugin, plugin, plan, reference)
    arc.pgdb.forget_schema_file(old_path)
    arc.pgdb.reload_schema_file(new_path, plugin=plugin, is_patch=False)
    result["renamed"] = True
    result["warnings"] = plan.warnings
    return result


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def delete_patch_file(plugin: str, name: str) -> dict:
    """Deletes the patch file. The columns it added stay in the database; no process declares them any more."""
    path = schema_file_path(plugin, name, kind="patches")
    if not path.is_file():
        arc.relay.throw(
            f"No patch file '{name}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    path.unlink()
    _forget_deleted_file(path)
    return {"ok": True}


def _serialize_op(op) -> dict:
    return {
        "kind": op.kind,
        "table": op.table,
        "plugin": op.plugin,
        "description": op.description,
        "destructive": op.destructive,
        "source": op.source,
        # Always-present idempotent upkeep (triggers, audit tables): applied every time, not a change to review.
        "maintenance": op.maintenance,
    }


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def preview_migration_plan(plugin: str | None = None, table: str | None = None) -> dict:
    """Entirely read-only — build_plan diffs against the live database but
    never writes to it. Reloads EVERY installed plugin's schemas/patches
    fresh from disk (not arc.pgdb's own cached, boot-time copies), so
    this reflects on-disk edits immediately, exactly what `arc pgdb
    plan` run fresh in a new process would show. load_schemas_dir/
    load_patches_dir already tolerate a missing directory (a plugin with
    no schemas/patches at all, e.g. gateway/redix) by returning []."""
    from admin._paths import plugin_dir

    all_schemas: list = []
    all_patches: list = []
    for name in arc.admin.list_installed_plugins():
        directory = plugin_dir(name)
        all_schemas.extend(load_schemas_dir(directory / "schemas", plugin=name))
        all_patches.extend(load_patches_dir(directory / "patches", plugin=name))

    async with arc.pgdb.acquire() as conn:
        plan = await psqldb_migrate.build_plan(conn, all_schemas, all_patches, only_table=table)
    if plugin:
        plan.ops = [op for op in plan.ops if op.plugin == plugin or op.table == "_bootstrap"]

    return {
        "empty": plan.is_empty(),
        "ops": [_serialize_op(op) for op in plan.ops],
        "warnings": plan.warnings,
    }


# --------------------------------------------------------------------- #
# Apply Now — table-scoped live apply (Frappe's "reload doctype", not a
# whole-system migrate). One function per file kind, matching every other
# verb pair in this module (save_schema_file/save_patch_file, ...); both
# funnel through _apply_or_preview, which does the actual work.
#
# `confirm` mirrors `arc pgdb migrate`'s own CLI posture exactly
# (docs/arc.MD §3.9's CLI table: "Always shows the plan first (even with
# --yes), single y/N confirm — no separate destructive-only gate"): a
# confirm=false call ALWAYS returns the plan without applying anything,
# regardless of whether it contains a destructive op; the caller is
# expected to render that plan (same shape preview_migration_plan already
# returns) and re-call with confirm=true only once a human has looked at
# it. The plan is rebuilt from disk + the live database on EVERY call,
# including the confirm=true one — never reused from an earlier response
# — so a file edited (or a concurrent apply on the same table) between the
# preview and the real apply can't silently apply stale ops.
# --------------------------------------------------------------------- #
async def _apply_or_preview(
    path: Path, plugin: str, loader, *, is_patch: bool, confirm: bool
) -> dict:
    kind = "patch" if is_patch else "schema"
    if not path.is_file():
        arc.relay.throw(
            f"No {kind} file '{path.stem}.json' for plugin '{plugin}'.", status=404, code="not_found"
        )
    try:
        candidate = loader(path, plugin=plugin)
    except (SchemaError, FieldError) as exc:
        arc.relay.throw(str(exc), status=400, code="invalid_schema")

    table = candidate.table
    # Serializes concurrent Apply Now calls against the SAME table — a real
    # guarantee across processes when redix is installed, the same weaker
    # in-process-only fallback otherwise (arc.relay.lock's own documented
    # tradeoff), same primitive save()'s own upsert race already uses.
    async with arc.relay.lock(f"schema_apply:{table}"):
        # Reloaded fresh from disk, every installed plugin — a REFERENCE on
        # this table may target another plugin's table, and vice versa;
        # same "read everything, diff scoped to one table" shape
        # preview_migration_plan already uses, via build_plan's own
        # only_table parameter (the exact mechanism `arc pgdb migrate -t`
        # already relies on — reused here, not reinvented).
        #
        # ALSO holds pgdb's own migration_lock (a Postgres advisory lock,
        # migrate.py's own cross-process serialization for `arc pgdb
        # migrate`) around the SAME build-then-apply window, on one shared
        # connection — found missing by this project's own failure-mode
        # audit: the arc.relay.lock above only ever serialized concurrent
        # Admin API calls against EACH OTHER. It shares nothing with the
        # CLI's advisory lock (a different mechanism entirely), so an
        # operator's `arc pgdb migrate` and an Admin UI "Apply Now" click
        # against the same table, at the same moment, had no mutual
        # exclusion between them at all. migration_lock's own polling
        # design means this just waits its turn rather than erroring if
        # the CLI already holds it — the correct "serialize, don't reject"
        # behavior its own docstring describes.
        all_schemas, all_patches = _schemas_on_disk(), _patches_on_disk()
        async with arc.pgdb.acquire() as conn, psqldb_migrate.migration_lock(conn):
            plan = await psqldb_migrate.build_plan(conn, all_schemas, all_patches, only_table=table)

            result = {
                "ok": True,
                "table": table,
                "empty": plan.is_empty(),
                "applied": False,
                "ops": [_serialize_op(op) for op in plan.ops],
                "warnings": plan.warnings,
                "migration_file": None,
                "process_warning": None,
            }
            if plan.is_empty() or not confirm:
                return result

            reference = psqldb_migrate.migration_reference()
            # Same pgdb.premigration/postmigration events `arc pgdb migrate`
            # emits (pgdb.migrate's own comment above PRE_MIGRATION_EVENT has
            # the contract) — one shared payload builder so the two paths
            # cannot drift. Real changes only; handlers' failures are
            # logged by emit_migration_event and never fail this apply.
            event_payload = psqldb_migrate.migration_event_payload(
                plan, source="admin", reference=reference, plugin=plugin, table=table
            )
            if plan.has_real_changes():
                await psqldb_migrate.emit_migration_event(
                    psqldb_migrate.PRE_MIGRATION_EVENT, event_payload
                )
            await psqldb_migrate.apply_plan(conn, plan, reference=reference)

        # Same audit-trail file `arc pgdb migrate` itself writes — plan.ops
        # here is already scoped to this one table (plus universal bootstrap
        # ops), so this never claims another table's pending changes as
        # applied (the class of bug the CLI's own `-p` scoping had, before
        # being fixed — only_table never had it, since _diff_table already
        # excludes anything not matching `table` at the source).
        migration_path = psqldb_migrate.write_migration_file(
            PLUGINS_ROOT / plugin, plugin, plan, reference
        )

        # THE live reload — this process's own arc.pgdb registry now
        # reflects the new shape for THIS table, immediately. See
        # reload_schema_file's own docstring for exactly what this does and
        # doesn't cover (in-process only, this phase).
        arc.pgdb.reload_schema_file(path, plugin=plugin, is_patch=is_patch)

        # After the reload, so a handler already sees the new shape in this
        # process's registry; after the lock released, so a slow handler
        # never holds up another migrate.
        if plan.has_real_changes():
            await psqldb_migrate.emit_migration_event(
                psqldb_migrate.POST_MIGRATION_EVENT, event_payload
            )

        result["applied"] = True
        result["migration_file"] = str(migration_path)
        # Other processes notice on their own: every bridge-running ARC
        # process (gateway workers, lineup worker/scheduler) polls pgdb's
        # reload stamp — max(applied_at) in _patch_history, which this
        # apply just moved — and reconciles from disk within seconds
        # (arc.events' process bridge). `arc reload` pushes it instantly;
        # `arc ps` shows who's registered. Only a process running WITHOUT
        # the bridge (older code, or a bare script) still needs a restart.
        result["process_warning"] = (
            "Applied and reloaded here immediately. Other running ARC processes "
            "(gateway workers, lineup worker/scheduler) auto-reconcile within a few "
            "seconds via the schema-version watcher — run `arc reload` to push it "
            "instantly, or `arc ps` to see registered processes. Only processes "
            "running without the reload bridge need a restart."
        )
        return result


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def apply_schema_file(plugin: str, name: str, confirm: bool = False) -> dict:
    """Apply Now for a schema file — see this module's own docstring and
    _apply_or_preview for the full design. `confirm=False` (the default)
    is a dry preview: builds and returns the plan, applies nothing."""
    path = schema_file_path(plugin, name, kind="schemas")
    return await _apply_or_preview(path, plugin, load_schema_file, is_patch=False, confirm=confirm)


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def apply_patch_file(plugin: str, name: str, confirm: bool = False) -> dict:
    """Apply Now for a patch file — identical shape to apply_schema_file."""
    path = schema_file_path(plugin, name, kind="patches")
    return await _apply_or_preview(path, plugin, load_patch_file, is_patch=True, confirm=confirm)


_KINDS = ("schemas", "patches")


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_schema_workspace() -> dict:
    """Every schema and patch file the Schema Builder may show, with its content, in one call.

    {files: [{plugin, kind, name, content, applied, read_only}]}. The builder needs all of them at
    once: a REFERENCE picker, the relations view and the cross-file checks read every file.
    `applied` is whether the table has been migrated (for a patch: its base table); `read_only` marks
    tables the admin console manages itself. A file that is not valid JSON is left out and logged.
    Plugins the builder hides (admin._exclusions) are not listed."""
    from admin._exclusions import SCHEMA_BUILDER, excluded_for

    hidden = excluded_for(SCHEMA_BUILDER)
    migrated = {r["table"] for r in await arc.relay.sql('SELECT DISTINCT "table" FROM "_field_registry"')}
    files = []
    file_names: dict[str, str] = {}  # table -> the name of the file that declares it
    for plugin in arc.admin.list_installed_plugins():
        if plugin in hidden:
            continue
        for kind in _KINDS:
            directory = schemas_dir(plugin) if kind == "schemas" else patches_dir(plugin)
            for stem in _read_json_files(directory):
                try:
                    content = json.loads((directory / f"{stem}.json").read_text())
                except (OSError, ValueError) as exc:
                    _logger.warning("schema workspace: skipped %s/%s/%s.json: %s", plugin, kind, stem, exc)
                    continue
                # Same rule the loaders use: a leading underscore survives only for a "system" schema, and a
                # patch resolves to whatever table already exists. Without it `_users` reads as `users`,
                # is not found in the registry, and shows as "not migrated" while it is.
                system = kind == "patches" or bool(isinstance(content, dict) and content.get("system"))
                table = slugify_table_name(stem, system=system)
                files.append(
                    {
                        "plugin": plugin,
                        "kind": kind,
                        "name": stem,
                        "content": content,
                        "applied": table in migrated,
                        "read_only": kind == "schemas" and (table in PROTECTED_WRITE_TABLES or table.startswith("_audit_")),
                    }
                )
                if kind == "schemas":
                    file_names[table] = stem
    # The builder finds a target by its file name; a hand-written file may spell it another way.
    for file in files:
        fields = file["content"].get("fields") if isinstance(file["content"], dict) else None
        for field in fields if isinstance(fields, list) else ():
            if isinstance(field, dict) and isinstance(field.get("target"), str):
                field["target"] = file_names.get(to_table_name(field["target"]), field["target"])
    return {"files": files}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def preview_schema_plan(plugin: str, name: str, kind: str, content: dict) -> dict:
    """What applying `content` as `<plugin>/<kind>/<name>.json` would do to the database. Nothing is written.

    Same answer apply_schema_file/apply_patch_file give with confirm=false, but for a draft that has not
    been saved: {ok, table, empty, ops, warnings}. A draft that is not valid is refused with the same 4xx
    save_schema_file would give, so the builder can show the reason before anything reaches the disk."""
    if kind not in _KINDS:
        arc.relay.throw("Kind must be 'schemas' or 'patches'.", status=400, code="bad_kind")
    is_patch = kind == "patches"
    path = schema_file_path(plugin, name, kind=kind)
    candidate = _validated_candidate(
        path, content, loader=load_patch_file if is_patch else load_schema_file, plugin=plugin, is_patch=is_patch
    )
    own = lambda s: s.plugin == plugin and s.source_path.stem == name  # noqa: E731 - the draft replaces its own saved version
    schemas = [s for s in _schemas_on_disk() if is_patch or not own(s)]
    patches = [s for s in _patches_on_disk() if not (is_patch and own(s))]
    (patches if is_patch else schemas).append(candidate)
    async with arc.pgdb.acquire() as conn:
        plan = await psqldb_migrate.build_plan(conn, schemas, patches, only_table=candidate.table)
    return {
        "ok": True,
        "table": candidate.table,
        "empty": plan.is_empty(),
        "ops": [_serialize_op(op) for op in plan.ops],
        "warnings": plan.warnings,
    }


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_migrate_command(plugin: str | None = None, table: str | None = None) -> dict:
    """The operator runs this themselves, in a fresh process — that's what
    actually and correctly refreshes the running application's own schema
    cache (a fresh `arc.boot()` reloads every schema file from disk).
    Admin deliberately never runs apply_plan() itself — see this module's
    own docstring for why."""
    parts = ["arc", "pgdb", "migrate"]
    if plugin:
        parts += ["-p", plugin]
    if table:
        parts += ["-t", table]
    return {"command": " ".join(parts)}
