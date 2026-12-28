"""Two reads the new UI makes on every page load, and how they behaved on a real project:

* list_views read with a limit above the project's `relay_list_max_limit`, so relay refused it and every
  Data Browser table answered 500.
* list_schema_workspace looked a `"system": true` schema up without its leading underscore, so `_users`
  and the other system tables never matched the field registry and were shown as "not migrated".
"""

import asyncio
import importlib
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).resolve().parent.parent / "api"
RELAY_MAX_LIMIT = 100  # what the project that showed the bug has configured


class Thrown(Exception):
    pass


def _throw(message, **kw):
    raise Thrown(message)


class _QueryError(Exception):
    pass


def _relay(**extra):
    return SimpleNamespace(throw=_throw, QueryError=_QueryError, whitelist=lambda **kw: (lambda f: f), **extra)


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(arc, "relay", _relay(), raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)

    def load(name):
        spec = importlib.util.spec_from_file_location(f"_t_ui_{name}", API / f"{name}.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    return load


def test_list_views_never_asks_relay_for_more_than_it_allows(api, monkeypatch):
    views = api("views_api")
    asked = []

    async def relay_list(table, *, filters=None, fields=None, limit=20, **kw):
        asked.append(limit)
        if limit is not None and limit > RELAY_MAX_LIMIT:
            raise _QueryError(f"limit {limit} exceeds the maximum of {RELAY_MAX_LIMIT} allowed")
        return []

    monkeypatch.setattr(arc, "relay", _relay(list=relay_list), raising=False)
    monkeypatch.setattr(views, "schema_or_throw", lambda table: SimpleNamespace(table=table))
    monkeypatch.setattr(views, "builtin_views", lambda schema: [])

    result = asyncio.run(views.list_views("employee", identity=SimpleNamespace(username="a")))

    assert result["views"] == []
    assert asked, "list_views should have read the table's saved views"
    assert all(limit is None or limit <= RELAY_MAX_LIMIT for limit in asked)


def test_a_system_table_is_applied_when_the_registry_knows_it(api, tmp_path, monkeypatch):
    from admin import _paths

    root = tmp_path / "plugins"
    (root / "demo" / "schemas").mkdir(parents=True)
    (root / "demo" / "patches").mkdir()
    monkeypatch.setattr(_paths, "PLUGINS_ROOT", root)
    field = {"id": "AA01", "name": "code", "type": "STRING", "length": 5, "unique": True}
    (root / "demo" / "schemas" / "_secret.json").write_text(json.dumps({"system": True, "fields": [field]}))
    (root / "demo" / "schemas" / "Plain.json").write_text(json.dumps({"fields": [field]}))
    (root / "demo" / "schemas" / "Waiting.json").write_text(json.dumps({"fields": [field]}))
    (root / "demo" / "patches" / "_secret.json").write_text(json.dumps({"fields": []}))

    async def sql(query, *args):
        return [{"table": "_secret"}, {"table": "plain"}]

    monkeypatch.setattr(arc, "relay", _relay(sql=sql), raising=False)
    monkeypatch.setattr(arc, "admin", SimpleNamespace(list_installed_plugins=lambda: ["demo"]), raising=False)
    schema_api = api("schema_api")

    files = asyncio.run(schema_api.list_schema_workspace())["files"]
    applied = {(f["kind"], f["name"]): f["applied"] for f in files}

    assert applied[("schemas", "_secret")] is True  # `_secret`, not `secret`
    assert applied[("schemas", "Plain")] is True
    assert applied[("schemas", "Waiting")] is False  # genuinely not migrated
    assert applied[("patches", "_secret")] is True  # a patch resolves to the existing system table


def test_a_tables_schema_names_its_patches_and_who_declared_each_field(api, monkeypatch, tmp_path):
    """Row Details puts a patch's fields in its own tab (or the Addons tab): the schema says who added what."""
    from pgdb.model import load_patch_file, load_schema_file

    (tmp_path / "schemas").mkdir()
    (tmp_path / "patches").mkdir()
    (tmp_path / "schemas" / "Customer.json").write_text(json.dumps({"fields": [{"id": "AA01", "name": "code", "type": "STRING"}]}))
    (tmp_path / "patches" / "Customer.json").write_text(json.dumps({"fields": [
        {"break": "tab", "label": "Loyalty"},
        {"id": "PA01", "name": "points", "type": "INT"},
    ]}))
    owner = load_schema_file(tmp_path / "schemas" / "Customer.json", plugin="crm")
    patch = load_patch_file(tmp_path / "patches" / "Customer.json", plugin="loyalty")
    merged = SimpleNamespace(**{**owner.__dict__, "fields": [*owner.fields, *patch.fields]})
    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda t: merged, schemas=lambda: [merged], patches=lambda: [patch]), raising=False)
    introspect = api("introspect_api")
    out = asyncio.run(introspect.get_table_schema(owner.table))
    assert {f["name"]: f["declared_by"] for f in out["fields"]} == {"code": "crm", "points": "loyalty"}
    assert out["patches"] == [{"plugin": "loyalty", "fields": ["points"], "layout": [{"break": "tab", "label": "Loyalty"}, {"field": "points"}]}]


def test_an_unknown_table_is_a_400_that_names_only_that_table(api, monkeypatch):
    from pgdb.model import UnknownTable
    from relay.shapes import RelayError

    def schema(table):
        raise UnknownTable(table)

    def throw(message, *, status=400, code=None, extra=None):
        raise RelayError(message, status=status, code=code, extra=extra)

    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=schema), raising=False)
    introspect = api("introspect_api")
    monkeypatch.setattr(arc.relay, "throw", throw, raising=False)
    with pytest.raises(RelayError) as refused:
        asyncio.run(introspect.get_table_schema("Nope"))
    assert (refused.value.message, refused.value.status, refused.value.code) == ('Unknown table "Nope".', 400, "schema_error")


@pytest.mark.parametrize("name", ["_users", "_Users", " _USERS ", "_Audit_Shop", "_Job Log", "_trash"])
def test_a_protected_table_is_refused_however_its_name_is_written(api, monkeypatch, name):
    from relay.shapes import RelayError

    def throw(message, *, status=400, code=None, extra=None):
        raise RelayError(message, status=status, code=code, extra=extra)

    api("introspect_api")
    monkeypatch.setattr(arc.relay, "throw", throw, raising=False)
    from admin._dataops import require_not_protected

    require_not_protected("Users")  # another table: "_" is never added to a name
    with pytest.raises(RelayError) as refused:
        require_not_protected(name)
    assert (refused.value.status, refused.value.code) == (409, "protected_table")
