"""A UUID field's Auto Generate option, as the Admin sees it: it reaches the UI in the table's field list, a draft
that misuses it is refused with pgdb's reason before anything is saved, and switching it on shows in the review as
a "set default" step (new rows only) against the real planner (ARC_TEST_PG_DSN; skipped otherwise)."""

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

DSN = os.environ.get("ARC_TEST_PG_DSN")
API = Path(__file__).resolve().parent.parent / "api"

CODE = {"id": "AA01", "name": "code", "type": "STRING", "length": 20, "required": True, "unique": True}
PLAIN = {"audit": False, "fields": [CODE, {"id": "AA02", "name": "external_id", "type": "UUID"}]}
GENERATED = {"audit": False, "fields": [CODE, {"id": "AA02", "name": "external_id", "type": "UUID", "auto_generate": True}]}


class Thrown(Exception):
    pass


def _throw(message, **kw):
    raise Thrown(message)


class _QueryError(Exception):
    pass


def _relay(**extra):
    return SimpleNamespace(throw=_throw, QueryError=_QueryError, whitelist=lambda **kw: (lambda f: f), **extra)


def _load(name):
    spec = importlib.util.spec_from_file_location(f"_t_ag_{name}", API / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def root(tmp_path, monkeypatch):
    from admin import _paths

    plugins = tmp_path / "plugins"
    (plugins / "demo" / "schemas").mkdir(parents=True)
    monkeypatch.setattr(_paths, "PLUGINS_ROOT", plugins)
    monkeypatch.setattr(arc, "relay", _relay(), raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    monkeypatch.setattr(arc, "admin", SimpleNamespace(list_installed_plugins=lambda: ["demo"]), raising=False)
    return plugins


def test_the_field_list_tells_the_ui_which_fields_generate(root):
    from pgdb.model import load_schema_file

    path = root / "demo" / "schemas" / "Widget.json"
    path.write_text(json.dumps(GENERATED))
    schema = load_schema_file(path, plugin="demo")
    to_dict = _load("introspect_api")._field_to_dict
    by_name = {f.name: to_dict(f) for f in schema.fields}

    assert by_name["external_id"]["auto_generate"] is True
    assert by_name["code"]["auto_generate"] is False


@pytest.mark.parametrize(
    ("field", "reason"),
    [
        ({"id": "AA02", "name": "label", "type": "STRING", "length": 10, "auto_generate": True}, "only valid for type UUID"),
        ({"id": "AA02", "name": "external_id", "type": "UUID", "auto_generate": True, "default": "6f1c2d3e-0000-4000-8000-000000000000"}, "cannot be used together"),
    ],
)
def test_a_draft_that_misuses_it_is_refused_before_it_is_saved(root, field, reason):
    api = _load("schema_api")
    with pytest.raises(Exception, match=reason):
        asyncio.run(api.preview_schema_plan("demo", "Widget", "schemas", {"fields": [CODE, field]}))
    assert not (root / "demo" / "schemas" / "Widget.json").exists()


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_switching_it_on_is_reviewed_as_a_default_for_new_rows(root, monkeypatch):
    import asyncpg
    from pgdb import migrate as pm
    from pgdb.model import load_schemas_dir

    (root / "demo" / "schemas" / "Widget.json").write_text(json.dumps(PLAIN))

    async def run():
        conn = await asyncpg.connect(DSN)

        @asynccontextmanager
        async def acquire():
            yield conn

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(acquire=acquire), raising=False)
        monkeypatch.setattr(arc, "relay", _relay(sql=sql), raising=False)
        api = _load("schema_api")
        try:
            for name in ("_trash", "_field_registry", "_patch_history", "_unique_together", "widget"):
                await conn.execute(f'DROP TABLE IF EXISTS "{name}" CASCADE')
            plan = await pm.build_plan(conn, load_schemas_dir(root / "demo" / "schemas", plugin="demo"), [])
            await pm.apply_plan(conn, plan, reference=pm.migration_reference())

            on = await api.preview_schema_plan("demo", "Widget", "schemas", GENERATED)
            steps = [o for o in on["ops"] if o["table"] == "widget" and o["kind"] == "set_default"]
            assert len(steps) == 1 and not steps[0]["destructive"]
            assert "new rows only" in steps[0]["description"]

            same = await api.preview_schema_plan("demo", "Widget", "schemas", PLAIN)
            assert not [o for o in same["ops"] if o["table"] == "widget" and o["kind"] == "set_default"]
        finally:
            for name in ("widget", "_unique_together", "_patch_history", "_field_registry", "_trash"):
                await conn.execute(f'DROP TABLE IF EXISTS "{name}" CASCADE')
            await conn.close()

    asyncio.run(run())
