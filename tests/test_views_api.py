"""save_view against an in-memory relay: which error a refusal becomes, and that the default flag moves with the save.

Only the relay calls are faked; `normalize_query` and the name rules are the real ones."""

import asyncio
import importlib
import importlib.util
from itertools import count
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc
from pgdb.validation import ValidationError

API = Path(__file__).resolve().parent.parent / "api"
ME = SimpleNamespace(email="me@x.io")


class Thrown(Exception):
    def __init__(self, message, status=400, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


class FakeRelay:
    """Just enough of arc.relay for `_table_views`: list by equality filters, save, save_many, delete, get."""

    def __init__(self):
        self.rows: dict[str, dict] = {}
        self.ids = count(1)
        self.save_many_calls: list[list[dict]] = []
        self.fail_save_with: Exception | None = None
        self.extra_rows_after_save = 0

    throw = staticmethod(_throw)
    QueryError = Exception
    whitelist = staticmethod(lambda **kw: (lambda f: f))

    async def list(self, table, *, filters=None, fields=None, limit=None, **kw):
        return [dict(r) for r in self.rows.values() if all(r.get(k) == v for k, v in (filters or {}).items())]

    async def get(self, table, key, fields=None):
        row = self.rows.get(str(key))
        return dict(row) if row else None

    def _put(self, data):
        row = {"is_default": False, **data}
        row.setdefault("id", f"v{next(self.ids)}")
        self.rows[str(row["id"])] = {**self.rows.get(str(row["id"]), {}), **row}
        return self.rows[str(row["id"])]

    async def save(self, table, data, by=None):
        if self.fail_save_with:
            raise self.fail_save_with
        saved = self._put(data)
        for _ in range(self.extra_rows_after_save):  # a racing save landing in between
            self._put({"table": data["table"], "owner": data["owner"], "name": f"other{next(self.ids)}", "scope": "personal", "position": 9})
        return dict(saved)

    async def save_many(self, table, rows, by=None):
        self.save_many_calls.append(rows)
        for row in rows:
            self._put(row)

    async def delete(self, table, row_id, by=None):
        self.rows.pop(str(row_id), None)


@pytest.fixture
def views(monkeypatch):
    relay = FakeRelay()
    monkeypatch.setattr(arc, "relay", relay, raising=False)
    spec = importlib.util.spec_from_file_location("_t_views_api", API / "views_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "schema_or_throw", lambda table: SimpleNamespace(table=table))
    monkeypatch.setattr(module, "normalize_query", lambda schema, query: query)
    module.relay = relay
    return module


def _save(views, **kw):
    kw.setdefault("query", {})
    return asyncio.run(views.save_view("t", kw.pop("name", "A"), identity=ME, **kw))


def test_a_duplicate_name_and_any_other_refusal_are_told_apart(views):
    views.relay.fail_save_with = ValidationError("'_table_views': Key (table, scope, owner, name)=(t, personal, me, A) already exists.")
    with pytest.raises(Thrown) as dup:
        _save(views)
    assert dup.value.status == 409 and dup.value.code == "duplicate_view_name"

    views.relay.fail_save_with = ValidationError("'_table_views': 'name' is too long")
    with pytest.raises(Thrown) as other:
        _save(views)
    assert other.value.status == 422 and other.value.code == "invalid_value" and "too long" not in str(other.value)


def test_a_new_default_replaces_the_old_one(views):
    first = _save(views, name="One", is_default=True)
    second = _save(views, name="Two", is_default=True)
    assert [r["is_default"] for r in views.relay.rows.values()] == [False, True]
    assert views.relay.rows[first["id"]]["is_default"] is False and views.relay.rows[second["id"]]["is_default"] is True


def test_editing_a_view_into_the_default_is_one_write(views):
    first = _save(views, name="One", is_default=True)
    second = _save(views, name="Two")
    views.relay.save_many_calls.clear()
    _save(views, name="Two", view_id=second["id"], is_default=True)
    assert len(views.relay.save_many_calls) == 1  # the view and the old default's switch-off travel together
    assert {r["id"] for r in views.relay.save_many_calls[0]} == {first["id"], second["id"]}
    assert views.relay.rows[first["id"]]["is_default"] is False and views.relay.rows[second["id"]]["is_default"] is True


def test_a_save_that_loses_the_race_for_the_last_slot_undoes_itself(views, monkeypatch):
    monkeypatch.setattr(views, "MAX_VIEWS_PER_OWNER_AND_TABLE", 3)
    _save(views, name="One")
    views.relay.extra_rows_after_save = 2  # two others got in while this one was being saved
    with pytest.raises(Thrown) as full:
        _save(views, name="Two")
    assert full.value.status == 409 and full.value.code == "too_many_views"
    assert "Two" not in {r.get("name") for r in views.relay.rows.values()}
