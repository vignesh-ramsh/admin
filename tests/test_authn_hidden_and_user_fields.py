"""authn's tables are not offered in the Schema Builder (the Data Browser already hid them), and the Users pop-up's
field list carries what it shows — but never the password hash."""

import importlib
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import arc

from admin._exclusions import DATA_BROWSER, SCHEMA_BUILDER, filter_plugins

API = Path(__file__).resolve().parent.parent / "api"


def test_authn_is_hidden_from_the_schema_builder_and_the_data_browser():
    installed = ["authn", "admin", "shop", "relay"]
    assert filter_plugins(installed, SCHEMA_BUILDER) == ["shop"]
    assert filter_plugins(installed, DATA_BROWSER) == ["shop"]
    assert filter_plugins(installed, None) == installed


def test_the_users_field_list_has_the_pop_up_fields_and_never_the_password_hash(monkeypatch):
    monkeypatch.setattr(arc, "relay", SimpleNamespace(whitelist=lambda **kw: (lambda f: f)), raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    spec = importlib.util.spec_from_file_location("_t_users_api_fields", API / "users_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    fields = module._USER_LIST_FIELDS
    assert {"failed_login_count", "locked_until", "theme", "updated_by", "last_login_at"} <= set(fields)
    assert "password_hash" not in fields
