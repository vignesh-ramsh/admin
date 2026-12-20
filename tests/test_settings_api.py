"""What the Settings page relies on from settings_api: the secrets stay out, and a value can be taken back to
its default without losing the description. `arc.settings` is a small fake that follows the real one's rules."""

import asyncio
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).resolve().parent.parent / "api"


class Thrown(Exception):
    def __init__(self, message, status=None, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


class OperatorOnlyError(Exception):
    pass


class SettingsError(Exception):
    pass


def _fake_settings():
    store = {
        "authn_session_ttl_hours": {"value": "72", "kind": "setting", "type": "int", "default": 168, "doc": "ttl", "operator_only": False},
        "relay_cors_origins": {"value": None, "kind": "setting", "type": "str", "default": "", "doc": "cors", "operator_only": True, "applies": "restart"},
        "filer_signing_secret": {"value": None, "kind": "secret", "type": None, "default": None, "doc": "", "operator_only": False},
    }
    deleted: list[str] = []
    waiting: dict[str, list[dict]] = {}

    def delete(key, operator=False):
        if store[key]["operator_only"] and not operator:
            raise OperatorOnlyError(f"'{key}' can only be changed on the server")
        had = store[key]["value"] is not None
        store[key]["value"] = None
        deleted.append(key)
        return had

    return SimpleNamespace(
        list_all=lambda: store, is_secret=lambda key: store.get(key, {}).get("kind") == "secret", delete=delete,
        applies=lambda key: store.get(key, {}).get("applies"), waiting_for_restart=lambda: dict(waiting),
        waiting=waiting,
        OperatorOnlyError=OperatorOnlyError, SettingsError=SettingsError, deleted=deleted,
    )


def _load(monkeypatch):
    monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, whitelist=lambda **kw: (lambda f: f)), raising=False)
    monkeypatch.setattr(arc, "settings", _fake_settings(), raising=False)
    spec = importlib.util.spec_from_file_location("_t_settings_api", API / "settings_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_listing_never_holds_a_secret(monkeypatch):
    api = _load(monkeypatch)
    assert [r["key"] for r in asyncio.run(api.list_settings())] == ["authn_session_ttl_hours", "relay_cors_origins"]


def test_clearing_a_value_goes_back_to_the_default(monkeypatch):
    api = _load(monkeypatch)
    assert asyncio.run(api.clear_setting(" authn_session_ttl_hours ")) == {
        "key": "authn_session_ttl_hours", "cleared": True, "applies": None, "waiting": [],
    }
    assert arc.settings.list_all()["authn_session_ttl_hours"]["value"] is None
    # nothing left to clear is not an error
    assert asyncio.run(api.clear_setting("authn_session_ttl_hours"))["cleared"] is False


@pytest.mark.parametrize(("key", "status", "code"), [("filer_signing_secret", 403, "secret_cli_only"), ("relay_cors_origins", 403, "operator_only"), ("nope", 404, "no_such_key")])
def test_clearing_refuses_what_it_must(monkeypatch, key, status, code):
    api = _load(monkeypatch)
    with pytest.raises(Thrown) as e:
        asyncio.run(api.clear_setting(key))
    assert (e.value.status, e.value.code) == (status, code)
    assert arc.settings.deleted == []


def test_a_row_says_when_a_change_is_used_and_who_still_waits(monkeypatch):
    """`waiting` names the processes still on the value they started with; a key nothing waits for has []."""
    api = _load(monkeypatch)
    arc.settings.waiting["relay_cors_origins"] = [{"pid": 11, "role": "gateway"}]
    rows = {r["key"]: r for r in asyncio.run(api.list_settings())}
    assert rows["relay_cors_origins"]["applies"] == "restart"
    assert rows["relay_cors_origins"]["waiting"] == [{"pid": 11, "role": "gateway"}]
    assert rows["authn_session_ttl_hours"]["waiting"] == []


def test_clearing_answers_when_it_is_used(monkeypatch):
    api = _load(monkeypatch)
    arc.settings.waiting["authn_session_ttl_hours"] = [{"pid": 12, "role": "lineup"}]
    answer = asyncio.run(api.clear_setting("authn_session_ttl_hours"))
    assert answer["cleared"] is True and answer["waiting"] == [{"pid": 12, "role": "lineup"}]


def _with_set(monkeypatch):
    api = _load(monkeypatch)
    written = []
    arc.settings.set = lambda key, value, **kw: written.append((key, value, kw))
    arc.relay.context = lambda: SimpleNamespace(user="admin@example.com")
    arc.relay.actor = lambda: "admin@example.com"
    return api, written


def test_a_new_setting_must_say_its_type(monkeypatch):
    api, written = _with_set(monkeypatch)
    with pytest.raises(Thrown) as e:
        asyncio.run(api.set_setting("shop_banner", "hello", description="The banner text."))
    assert (e.value.status, e.value.code) == (400, "type_required")
    assert "str, int, float or bool" in str(e.value)
    assert written == []


def test_a_new_setting_with_its_type_and_description_is_created(monkeypatch):
    api, written = _with_set(monkeypatch)
    asyncio.run(api.set_setting("shop_banner", "hello", value_type="str", description="The banner text."))
    assert written[0][0] == "shop_banner" and written[0][2]["type"] == "str"


def test_changing_an_existing_setting_needs_no_type(monkeypatch):
    api, written = _with_set(monkeypatch)
    asyncio.run(api.set_setting("authn_session_ttl_hours", "48"))
    assert written[0][:2] == ("authn_session_ttl_hours", "48")
