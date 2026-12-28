"""Saving schema files that have Child table fields: a child table may be made first and may have several parents,
but one table cannot have two Child table fields for the same child. No database needed."""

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
    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, code)


def _line(n, target="line"):
    return {"id": f"BB0{n}", "name": f"line_{n}", "type": "TABLE", "target": target}


@pytest.fixture
def api(tmp_path, monkeypatch):
    from admin import _paths

    root = tmp_path / "plugins"
    (root / "shop" / "schemas").mkdir(parents=True)
    (root / "shop" / "patches").mkdir(parents=True)
    monkeypatch.setattr(_paths, "PLUGINS_ROOT", root)
    monkeypatch.setattr(arc, "admin", SimpleNamespace(list_installed_plugins=lambda: ["shop"]), raising=False)
    monkeypatch.setattr(
        arc,
        "relay",
        SimpleNamespace(throw=_throw, QueryError=_QueryError, whitelist=lambda **kw: (lambda f: f)),
        raising=False,
    )
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    spec = importlib.util.spec_from_file_location("_t_child_links", API / "schema_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.root = root
    return module


async def _save(api, name, fields, *, child=False):
    await api.save_schema_file("shop", name, {"system": False, "audit": False, "child": child, "fields": fields})


async def test_a_child_table_can_be_saved_before_any_parent_points_at_it(api):
    await _save(api, "line", [{"id": "AA01", "name": "note", "type": "STRING", "length": 40}], child=True)
    assert (api.root / "shop" / "schemas" / "line.json").is_file()


async def test_several_tables_can_point_at_the_same_child_table(api):
    await _save(api, "line", [{"id": "AA01", "name": "note", "type": "STRING", "length": 40}], child=True)
    await _save(api, "order", [NAME, _line(1)])
    await _save(api, "quote", [NAME, _line(1)])
    assert {p.name for p in (api.root / "shop" / "schemas").iterdir()} == {"line.json", "order.json", "quote.json"}


async def test_one_table_cannot_point_at_the_same_child_table_twice(api):
    await _save(api, "line", [{"id": "AA01", "name": "note", "type": "STRING", "length": 40}], child=True)
    with pytest.raises(Thrown, match="only once") as err:
        await _save(api, "order", [NAME, _line(1), _line(2)])
    assert err.value.code == "duplicate_child_table"
    assert not (api.root / "shop" / "schemas" / "order.json").exists()  # nothing was written


async def test_editing_a_table_may_keep_its_own_child_table_field(api):
    await _save(api, "line", [{"id": "AA01", "name": "note", "type": "STRING", "length": 40}], child=True)
    await _save(api, "order", [NAME, _line(1)])
    await _save(api, "order", [NAME, _line(1), {"id": "AA05", "name": "memo", "type": "TEXT"}])  # saved over itself


async def test_a_patch_cannot_add_a_second_field_for_a_child_the_table_already_has(api):
    await _save(api, "line", [{"id": "AA01", "name": "note", "type": "STRING", "length": 40}], child=True)
    await _save(api, "order", [NAME, _line(1)])
    other = api.root / "other"
    (other / "patches").mkdir(parents=True)
    (other / "schemas").mkdir()
    # a plugin that patches Order from outside
    import arc as _arc

    _arc.admin.list_installed_plugins = lambda: ["shop", "other"]
    with pytest.raises(Thrown, match="only once"):
        await api.save_patch_file("other", "order", {"fields": [{"id": "CC01", "name": "more", "type": "TABLE", "target": "line"}]})


@pytest.mark.parametrize("name", ["PaymentEntry", "Payment Entry", "payment entry", "payment-entry", "_payment_entry", "payment_entry_"])
async def test_a_new_table_is_named_like_its_table_only(api, name):
    with pytest.raises(Thrown, match="Use small letters, digits and '_', with no spaces") as refused:
        await _save(api, name, [NAME])
    assert refused.value.code == "invalid_name"
    assert list((api.root / "shop" / "schemas").glob("*.json")) == []


async def test_a_file_that_already_has_another_name_can_still_be_edited(api):
    """A hand-made or older file keeps working in the builder; only a NEW one has to have a plain name."""
    old = api.root / "shop" / "schemas" / "Payment Entry.json"
    old.write_text('{"fields": []}')
    await _save(api, "Payment Entry", [NAME])
    assert "AA01" in old.read_text()
    await _save(api, "payment_batch", [NAME, {"id": "AA02", "name": "entry", "type": "REFERENCE", "target": "Payment Entry"}])
    with pytest.raises(Thrown, match="still referenced by payment_batch.entry"):
        await api.delete_schema_file("shop", "Payment Entry")


async def test_a_table_cannot_be_renamed_to_a_name_with_capitals_or_spaces(api):
    await _save(api, "payment", [NAME])
    for name in ("PaymentEntry", "payment entry"):
        with pytest.raises(Thrown, match="Use small letters") as refused:
            await api.rename_schema_file("shop", "payment", name)
        assert refused.value.code == "invalid_name"
    assert (await api.rename_schema_file("shop", "payment", "payment_entry"))["new_table"] == "payment_entry"
