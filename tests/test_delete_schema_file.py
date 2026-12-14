"""Deleting a schema or patch file from the Schema Builder: the table must stop being served at once, in this process
and in every other one; the table itself stays in the database; and a schema another one still points at is refused.
No database needed (the few queries are stubbed)."""

import importlib
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).resolve().parent.parent / "api"
NAME = {"id": "AA01", "name": "name", "type": "STRING", "length": 80, "required": True, "unique": True}


class _QueryError(Exception):
    pass


class Thrown(Exception):
    def __init__(self, message, code=None, status=None):
        super().__init__(message)
        self.code, self.status = code, status


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, code, status)


@pytest.fixture
def world(tmp_path, monkeypatch):
    from admin import _paths

    root = tmp_path / "plugins"
    for kind in ("schemas", "patches"):
        (root / "shop" / kind).mkdir(parents=True)
    monkeypatch.setattr(_paths, "PLUGINS_ROOT", root)

    forgotten, broadcasts = [], []
    registry = {"leavepolicy": 3}  # table -> rows: what the database still has

    async def sql(query, *args):
        if "_field_registry" in query:
            return [{"n": 1}] if args[0] in registry else []
        table = query.split('"')[1]
        return [{"n": registry[table]}]

    monkeypatch.setattr(arc, "admin", SimpleNamespace(list_installed_plugins=lambda: ["shop"]), raising=False)
    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(forget_schema_file=forgotten.append), raising=False)
    monkeypatch.setattr(arc, "events", SimpleNamespace(broadcast=broadcasts.append), raising=False)
    monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, QueryError=_QueryError, sql=sql, whitelist=lambda **kw: (lambda f: f)), raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    spec = importlib.util.spec_from_file_location("_t_delete_schema", API / "schema_api.py")
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)

    def write(kind, stem, fields, **flags):
        path = root / "shop" / kind / f"{stem}.json"
        path.write_text(json.dumps({"fields": fields} if kind == "patches" else {"system": False, "audit": False, "child": False, "fields": fields, **flags}))
        return path

    return SimpleNamespace(api=api, write=write, forgotten=forgotten, broadcasts=broadcasts, registry=registry, root=root)


async def test_a_deleted_schema_is_forgotten_here_and_every_other_process_is_told(world):
    path = world.write("schemas", "LeavePolicy", [NAME])
    out = await world.api.delete_schema_file("shop", "LeavePolicy")
    assert not path.exists()
    assert world.forgotten == [path]  # this process stops serving it before the answer goes back
    assert world.broadcasts == ["pgdb.schemas.reread"]  # the others read the files again
    assert out == {"ok": True, "table": "leavepolicy", "in_database": True, "rows": 3}  # the table is not dropped


async def test_a_schema_never_migrated_says_nothing_stays_behind(world):
    world.write("schemas", "Draft", [NAME])
    out = await world.api.delete_schema_file("shop", "Draft")
    assert out["in_database"] is False and out["rows"] == 0


async def test_a_failing_broadcast_does_not_undo_the_delete(world, monkeypatch):
    def broken(name):
        raise RuntimeError("settings store is down")

    monkeypatch.setattr(arc.events, "broadcast", broken)
    path = world.write("schemas", "LeavePolicy", [NAME])
    out = await world.api.delete_schema_file("shop", "LeavePolicy")
    assert out["ok"] and not path.exists() and world.forgotten == [path]


async def test_a_schema_another_one_points_at_cannot_be_deleted(world):
    world.write("schemas", "Dept", [NAME])
    world.write("schemas", "Emp", [NAME, {"id": "AA02", "name": "dept", "type": "REFERENCE", "target": "Dept"}])
    with pytest.raises(Thrown, match=r"still referenced by emp\.dept") as err:
        await world.api.delete_schema_file("shop", "Dept")
    assert err.value.code == "still_referenced" and err.value.status == 409
    assert (world.root / "shop" / "schemas" / "Dept.json").is_file()  # nothing was deleted
    assert world.forgotten == [] and world.broadcasts == []


async def test_a_schema_may_point_at_itself_and_still_be_deleted(world):
    world.write("schemas", "Node", [NAME, {"id": "AA02", "name": "up", "type": "REFERENCE", "target": "Node"}])
    assert (await world.api.delete_schema_file("shop", "Node"))["ok"]


async def test_a_deleted_patch_is_forgotten_too(world):
    world.write("schemas", "Widget", [NAME])
    path = world.write("patches", "Widget", [{"id": "BB01", "name": "extra", "type": "STRING", "length": 10}])
    assert (await world.api.delete_patch_file("shop", "Widget")) == {"ok": True}
    assert not path.exists() and world.forgotten == [path] and world.broadcasts == ["pgdb.schemas.reread"]


async def test_deleting_a_file_that_is_not_there_is_a_404(world):
    with pytest.raises(Thrown) as err:
        await world.api.delete_schema_file("shop", "Nothing")
    assert err.value.code == "not_found"
