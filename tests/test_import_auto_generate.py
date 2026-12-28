"""Importing a file: an empty cell for a required UUID is accepted only when that UUID is auto-generated."""

import importlib
import json
from types import SimpleNamespace

import pytest

import arc
from pgdb.model import load_schema_file

NAME = {"id": "AA01", "name": "code", "type": "STRING", "length": 20, "required": True, "unique": True}


@pytest.fixture
def build_row(monkeypatch):
    relay = SimpleNamespace(whitelist=lambda **kw: (lambda f: f), QueryError=type("QueryError", (Exception,), {}), throw=lambda *a, **k: None)
    monkeypatch.setattr(arc, "relay", relay, raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    return importlib.import_module("admin.jobs.data_import_job")._build_row


def _columns(tmp_path, uuid_field):
    path = tmp_path / "Widget.json"
    path.write_text(json.dumps({"fields": [NAME, {"id": "AA02", "name": "ref", "type": "UUID", "required": True, **uuid_field}]}))
    return {f.name: f for f in load_schema_file(path, plugin="demo").fields}


def _run(build_row, columns, cells, import_type, **kw):
    mapping = {"code": "code", "ref": "ref"}
    return build_row(cells, mapping, columns, {}, null_on_empty=kw.get("null_on_empty", False), import_type=import_type)


@pytest.mark.parametrize("import_type", ["insert", "upsert"])
@pytest.mark.parametrize("empty", ["", None])
def test_an_empty_auto_generated_cell_is_left_out_so_the_database_makes_it(build_row, tmp_path, import_type, empty):
    columns = _columns(tmp_path, {"auto_generate": True})
    row, error = _run(build_row, columns, {"code": "A1", "ref": empty}, import_type)
    assert error is None and row == {"code": "A1"}


def test_a_given_value_is_still_kept(build_row, tmp_path):
    columns = _columns(tmp_path, {"auto_generate": True})
    value = "6f1c2d3e-0000-4000-8000-000000000000"
    row, error = _run(build_row, columns, {"code": "A1", "ref": value}, "insert")
    assert error is None and str(row["ref"]) == value


@pytest.mark.parametrize("import_type", ["insert", "upsert"])
def test_a_required_uuid_without_auto_generate_is_still_refused(build_row, tmp_path, import_type):
    columns = _columns(tmp_path, {})
    row, error = _run(build_row, columns, {"code": "A1", "ref": ""}, import_type)
    assert row is None and error == "'ref': required and empty in the source file"


def test_other_required_fields_are_still_refused_next_to_an_auto_generated_one(build_row, tmp_path):
    columns = _columns(tmp_path, {"auto_generate": True})
    row, error = _run(build_row, columns, {"code": "", "ref": ""}, "insert")
    assert row is None and error == "'code': required and empty in the source file"


@pytest.mark.parametrize("import_type", ["insert", "upsert"])
def test_an_empty_required_cell_with_a_default_is_left_out_so_the_default_fills_it(build_row, tmp_path, import_type):
    columns = _columns(tmp_path, {"default": "6f1c2d3e-0000-4000-8000-000000000000"})
    row, error = _run(build_row, columns, {"code": "A1", "ref": ""}, import_type)
    assert error is None and row == {"code": "A1"}
