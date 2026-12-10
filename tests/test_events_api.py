"""get_event_registry: the three parts `arc events` prints, served to the Events page. arc.relay and arc.events are
replaced by recording fakes; the real catalog and hook listing are the kernel's and relay's own tests."""

import asyncio
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).resolve().parent.parent / "api"

EVENTS = [{"name": "system.reload", "declared": True, "plugin": "kernel", "doc": "Reload.", "payload": ["reason"], "subscribers": []}]
PUSHED = {"signal": "SIGUSR1", "event": "system.reload", "sent_by": "arc reload", "stamps": ["pgdb"]}


def _load(monkeypatch, *, hooks):
    relay = SimpleNamespace(whitelist=lambda **kw: (lambda f: f))
    if hooks is not None:
        relay.hooks = lambda: hooks
    monkeypatch.setattr(arc, "relay", relay, raising=False)
    monkeypatch.setattr(arc, "events", SimpleNamespace(catalog=lambda: EVENTS, pushed_signals=lambda: PUSHED), raising=False)
    spec = importlib.util.spec_from_file_location("_t_events_api", API / "events_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _hook(file):
    return {"table": "_users", "event": "validate", "handler": "check", "plugin": "authn", "file": file, "line": 3, "position": 1}


def test_it_returns_hooks_events_and_the_pushed_signals(monkeypatch):
    module = _load(monkeypatch, hooks=[_hook("/elsewhere/h.py")])
    monkeypatch.setattr(module, "_project_root", lambda: None)
    result = asyncio.run(module.get_event_registry())
    assert set(result) == {"hooks", "events", "pushed"}
    assert result["events"] == EVENTS and result["pushed"] == PUSHED
    assert result["hooks"][0]["handler"] == "check"


def test_files_inside_the_project_are_shown_relative(monkeypatch, tmp_path):
    module = _load(monkeypatch, hooks=[_hook(str(tmp_path / "plugins" / "authn" / "hooks" / "_users.py")), _hook("/outside/h.py")])
    monkeypatch.setattr(module, "_project_root", lambda: tmp_path)
    files = [row["file"] for row in asyncio.run(module.get_event_registry())["hooks"]]
    assert files == ["plugins/authn/hooks/_users.py", "/outside/h.py"]


def test_no_relay_hooks_is_null_not_an_empty_list(monkeypatch):
    module = _load(monkeypatch, hooks=None)
    monkeypatch.setattr(module, "_project_root", lambda: None)
    assert asyncio.run(module.get_event_registry())["hooks"] is None


def test_no_hooks_registered_is_an_empty_list(monkeypatch):
    module = _load(monkeypatch, hooks=[])
    monkeypatch.setattr(module, "_project_root", lambda: None)
    assert asyncio.run(module.get_event_registry())["hooks"] == []


def test_the_source_rows_are_not_modified(monkeypatch, tmp_path):
    original = _hook(str(tmp_path / "h.py"))
    module = _load(monkeypatch, hooks=[original])
    monkeypatch.setattr(module, "_project_root", lambda: tmp_path)
    asyncio.run(module.get_event_registry())
    assert original["file"] == str(tmp_path / "h.py")
