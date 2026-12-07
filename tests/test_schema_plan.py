"""The schema builder's two new reads: list_schema_workspace and preview_schema_plan.

Runs the real pgdb planner against a scratch PostgreSQL (ARC_TEST_PG_DSN); skipped otherwise."""

import asyncio
import importlib
import importlib.util
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc


class Thrown(Exception):
    pass


def _throw(message, **kw):
    raise Thrown(message)


class _QueryError(Exception):
    pass


DSN = os.environ.get("ARC_TEST_PG_DSN")
API = Path(__file__).resolve().parent.parent / "api"

WIDGET = {
    "audit": False,
    "fields": [
        {"id": "AA01", "name": "code", "type": "STRING", "length": 20, "required": True, "unique": True},
        {"id": "AA02", "name": "label", "type": "STRING", "length": 80},
    ],
}


def _load_schema_api():
    spec = importlib.util.spec_from_file_location("_t_schema_api", API / "schema_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_preview_plans_an_unsaved_draft_and_lists_the_workspace(tmp_path, monkeypatch):
    import asyncpg
    from pgdb import ddl
    from pgdb import migrate as pm

    from admin import _paths

    root = tmp_path / "plugins"
    (root / "demo" / "schemas").mkdir(parents=True)
    monkeypatch.setattr(_paths, "PLUGINS_ROOT", root)
    (root / "demo" / "schemas" / "Widget.json").write_text(json.dumps(WIDGET))

    async def run():
        conn = await asyncpg.connect(DSN)

        @asynccontextmanager
        async def acquire():
            yield conn

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        monkeypatch.setattr(arc, "admin", SimpleNamespace(list_installed_plugins=lambda: ["demo"]), raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(acquire=acquire), raising=False)
        monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, QueryError=_QueryError, whitelist=lambda **kw: (lambda f: f), sql=sql), raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        api = _load_schema_api()
        try:
            for name in ("_trash", "_field_registry", "_patch_history", "_unique_together", "widget", "extra"):
                await conn.execute(f'DROP TABLE IF EXISTS "{name}" CASCADE')

            # 1. nothing migrated: the saved file would create its table; the draft adds a column
            draft = {**WIDGET, "fields": [*WIDGET["fields"], {"id": "AA03", "name": "note", "type": "TEXT"}]}
            before = await api.preview_schema_plan("demo", "Widget", "schemas", draft)
            kinds = {(o["kind"], o["table"]) for o in before["ops"]}
            assert ("create_table", "widget") in kinds
            assert before["table"] == "widget" and before["empty"] is False
            # nothing was written: the file on disk is untouched
            assert json.loads((root / "demo" / "schemas" / "Widget.json").read_text()) == WIDGET

            # 2. a brand-new file that is not on disk yet
            extra = await api.preview_schema_plan("demo", "Extra", "schemas", {"fields": [{"id": "AA01", "name": "name", "type": "STRING", "length": 20, "unique": True}]})
            assert ("create_table", "extra") in {(o["kind"], o["table"]) for o in extra["ops"]}
            assert not (root / "demo" / "schemas" / "Extra.json").exists()

            # 3. migrate the saved file for real, then the workspace says applied
            from pgdb.model import load_schemas_dir

            schemas = load_schemas_dir(root / "demo" / "schemas", plugin="demo")
            plan = await pm.build_plan(conn, schemas, [])
            await pm.apply_plan(conn, plan, reference=pm.migration_reference())
            (root / "demo" / "schemas" / "Later.json").write_text(json.dumps({"fields": [{"id": "AA01", "name": "x", "type": "STRING", "length": 5, "unique": True}]}))
            (root / "demo" / "schemas" / "Broken.json").write_text("{not json")
            workspace = await api.list_schema_workspace()
            by_name = {f["name"]: f for f in workspace["files"]}
            assert set(by_name) == {"Widget", "Later"}  # the unreadable file is left out
            assert by_name["Widget"]["applied"] is True and by_name["Widget"]["read_only"] is False and by_name["Widget"]["content"] == WIDGET
            assert by_name["Later"]["applied"] is False
            (root / "demo" / "schemas" / "Later.json").unlink()
            (root / "demo" / "schemas" / "Broken.json").unlink()

            # 4. against the migrated table: unchanged draft has no real change, dropping a field is destructive
            same = await api.preview_schema_plan("demo", "Widget", "schemas", WIDGET)
            assert not [o for o in same["ops"] if o["table"] == "widget" and o["kind"] != "ensure_index"] or same["empty"]
            dropped = await api.preview_schema_plan("demo", "Widget", "schemas", {**WIDGET, "fields": WIDGET["fields"][:1]})
            assert any(o["kind"] == "drop_column" and o["destructive"] for o in dropped["ops"])

            # 5. an invalid draft is refused the way save would refuse it
            unique = {"id": "AA00", "name": "code", "type": "STRING", "length": 5, "unique": True}
            with pytest.raises(Exception, match="Bad Name"):
                await api.preview_schema_plan("demo", "Widget", "schemas", {"fields": [unique, {"id": "AA01", "name": "Bad Name", "type": "STRING"}]})
            with pytest.raises(Exception, match="Nope"):
                await api.preview_schema_plan("demo", "Widget", "schemas", {"fields": [unique, {"id": "AA01", "name": "ref", "type": "REFERENCE", "target": "Nope"}]})
            with pytest.raises(Exception, match="kind"):
                await api.preview_schema_plan("demo", "Widget", "nonsense", WIDGET)
        finally:
            for name in ("widget", "extra", "_unique_together", "_patch_history", "_field_registry", "_trash"):
                await conn.execute(f'DROP TABLE IF EXISTS "{name}" CASCADE')
            await conn.close()

    asyncio.run(run())
