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
        "relay_cors_origins": {"value": None, "kind": "setting", "type": "str", "default": "", "doc": "cors", "operator_only": True},
        "filer_signing_secret": {"value": None, "kind": "secret", "type": None, "default": None, "doc": "", "operator_only": False},
    }
    deleted: list[str] = []

    def delete(key, operator=False):
        if store[key]["operator_only"] and not operator:
            raise OperatorOnlyError(f"'{key}' can only be changed on the server")
        had = store[key]["value"] is not None
        store[key]["value"] = None
        deleted.append(key)
        return had

    return SimpleNamespace(
        list_all=lambda: store, is_secret=lambda key: store.get(key, {}).get("kind") == "secret", delete=delete,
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
    assert asyncio.run(api.clear_setting(" authn_session_ttl_hours ")) == {"key": "authn_session_ttl_hours", "cleared": True}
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
