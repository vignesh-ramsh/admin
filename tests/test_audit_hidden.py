"""What the row's History tab is given: an update lists only the fields that changed (a hash or an audit_hide field
as ****); a delete or a restore from the Trash is an event with no values. Rows the audit trigger wrote earlier hold
the whole row twice, or a whole-row copy for a delete, and read the same way."""

import importlib.util
from pathlib import Path
from types import SimpleNamespace

import arc

API = Path(__file__).resolve().parent.parent / "api"


def _audit_api(monkeypatch):
    monkeypatch.setattr(arc, "relay", SimpleNamespace(whitelist=lambda **kw: (lambda f: f), throw=None), raising=False)
    spec = importlib.util.spec_from_file_location("_t_audit_api", API / "audit_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_row_the_trigger_wrote_passes_through_with_secrets_masked(monkeypatch):
    api = _audit_api(monkeypatch)
    row = {"format": "diff", "before": {"full_name": "A", "password_hash": "****"}, "after": {"full_name": "B", "password_hash": "****"}}
    assert api._shape_change(row) == ({"full_name": "A", "password_hash": "****"}, {"full_name": "B", "password_hash": "****"}, None)
    # a real hash that somehow got into a diff row is still never shown
    assert api._shape_change({"format": "diff", "before": {"key_hash": "k1"}, "after": {"key_hash": "k2"}}) == (
        {"key_hash": "****"},
        {"key_hash": "****"},
        None,
    )


def test_an_old_full_row_is_cut_down_to_what_changed(monkeypatch):
    api = _audit_api(monkeypatch)
    before = {"id": "1", "email": "a@x", "password_hash": "$argon2id$old", "key_hash": "k", "updated_at": "t1", "updated_by": "u1"}
    after = {"id": "1", "email": "b@x", "password_hash": "$argon2id$new", "key_hash": "k", "updated_at": "t2", "updated_by": "u2"}
    b, a, event = api._shape_change({"before": before, "after": after})
    # the email and the password changed (the hash as ****); the id, the unchanged key hash and the stamps are not listed
    assert (b, a, event) == ({"email": "a@x", "password_hash": "****"}, {"email": "b@x", "password_hash": "****"}, None)
    assert before["password_hash"] == "$argon2id$old"  # the row read from the database is not changed
    assert api._shape_change({"before": {"password_hash": "h", "theme": "a"}, "after": {"password_hash": "h", "theme": "b"}}) == (
        {"theme": "a"},
        {"theme": "b"},
        None,
    )


def test_a_delete_or_a_restore_is_an_event_without_values(monkeypatch):
    api = _audit_api(monkeypatch)
    assert api._shape_change({"event": "deleted"}) == (None, None, "deleted")
    assert api._shape_change({"event": "restored"}) == (None, None, "restored")


def test_old_delete_rows_show_no_values_either(monkeypatch):
    api = _audit_api(monkeypatch)
    # a whole-row copy with no "after"
    assert api._shape_change({"before": {"token_hash": "t", "email": "a@x"}, "after": None}) == (None, None, "deleted")
    # the soft delete before it: a whole-row pair where _state went to 99 ...
    old = {"id": "1", "name": "n", "_state": 0, "updated_by": "a"}
    assert api._shape_change({"before": old, "after": {**old, "_state": 99, "updated_by": "b"}}) == (None, None, "deleted")
    # ... or, from the trigger just before this one, only that field
    assert api._shape_change({"format": "diff", "before": {"_state": 0}, "after": {"_state": 99}}) == (None, None, "deleted")


def test_a_row_from_before_inserts_stopped_being_recorded_keeps_its_shape(monkeypatch):
    api = _audit_api(monkeypatch)
    assert api._shape_change({"before": None, "after": {"email": "a@x", "password_hash": "h"}}) == (
        None,
        {"email": "a@x", "password_hash": "****"},
        None,
    )
    assert api._shape_change(None) == (None, None, None)
