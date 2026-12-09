"""admin._health: whatever a capability's health() returns becomes one standard card."""

import asyncio
from types import SimpleNamespace

from admin import _health


def test_a_standard_report_keeps_its_checks_and_gets_the_worst_status():
    card = _health.normalize({
        "ok": True,
        "summary": "Leave and staff.",
        "checks": [{"label": "A", "status": "ok", "detail": "fine"}, {"label": "B", "status": "warning", "detail": "slow", "ms": 40}],
        "metrics": [{"label": "People", "value": 231, "unit": "people"}],
    })
    assert card["status"] == "warning"
    assert card["standard"] is True
    assert card["checks"][1] == {"label": "B", "status": "warning", "detail": "slow", "ms": 40}
    assert card["metrics"] == [{"label": "People", "value": 231, "unit": "people"}]


def test_an_explicit_status_wins_and_ok_false_is_always_down():
    assert _health.normalize({"ok": True, "status": "warning"})["status"] == "warning"
    assert _health.normalize({"ok": False, "status": "ok", "summary": "x"})["status"] == "down"
    assert _health.normalize({"ok": False})["status"] == "down"


def test_a_legacy_report_becomes_metrics_and_an_error_becomes_a_down_check():
    card = _health.normalize({"ok": True, "routes": 12, "pool": {"size": 3, "idle": 2}, "queues": ["a", "b"]})
    assert card["standard"] is False
    assert card["status"] == "ok"
    assert {"label": "Routes", "value": 12} in card["metrics"]
    assert {"label": "Pool size", "value": 3} in card["metrics"]
    assert {"label": "Queues", "value": 2} in card["metrics"]
    broken = _health.normalize({"ok": False, "error": "connection refused"})
    assert broken["status"] == "down"
    assert broken["checks"][0]["detail"] == "connection refused"


def test_garbage_is_bounded_not_trusted():
    assert _health.normalize("nope")["status"] == "down"
    card = _health.normalize({"ok": True, "checks": [{"label": "x", "status": "weird", "detail": "d" * 5000}, {"detail": "no label"}, 7]})
    assert len(card["checks"]) == 1
    assert card["checks"][0]["status"] == "ok"
    assert len(card["checks"][0]["detail"]) == 500


class _Cap:
    def __init__(self, plugin, instance):
        self.plugin = plugin
        self.instance = instance


class _Healthy:
    async def health(self):
        return {"ok": True, "checks": [{"label": "up", "status": "ok", "detail": ""}]}


class _Raises:
    async def health(self):
        raise RuntimeError("boom")


class _Hangs:
    async def health(self):
        await asyncio.sleep(60)


class _Silent:
    pass


def test_collect_splits_system_from_plugins_and_survives_a_bad_capability(monkeypatch):
    monkeypatch.setattr(_health, "CHECK_TIMEOUT_SECONDS", 0.05)
    kernel = SimpleNamespace(capabilities=lambda: {
        "pgdb": _Cap("pgdb", _Healthy()),
        "hr": _Cap("hr", _Raises()),
        "crm": _Cap("crm", _Hangs()),
        "mail": _Cap("mail", _Silent()),
    })
    report = asyncio.run(_health.collect(kernel))
    assert [c["capability"] for c in report["system"]] == ["pgdb"]
    by_name = {c["capability"]: c for c in report["plugins"]}
    assert by_name["hr"]["status"] == "down" and "boom" in by_name["hr"]["checks"][0]["detail"]
    assert by_name["crm"]["status"] == "down" and "No answer" in by_name["crm"]["checks"][0]["detail"]
    assert by_name["mail"]["reported"] is False and by_name["mail"]["status"] is None
    assert report["status"] == "ok"
    assert report["overall"] == "down"


def test_the_admin_console_is_listed_with_the_framework_right_after_redix(monkeypatch):
    kernel = SimpleNamespace(capabilities=lambda: {
        name: _Cap(name, _Healthy()) for name in ("relay", "admin", "gateway", "redix", "pgdb", "lineup", "authn", "filer")
    })
    report = asyncio.run(_health.collect(kernel))
    assert [c["capability"] for c in report["system"]] == ["gateway", "lineup", "pgdb", "redix", "admin", "relay"]
    assert [c["capability"] for c in report["plugins"]] == ["authn", "filer"]


def test_each_card_names_the_git_branch_of_its_plugin_repo(monkeypatch, tmp_path):
    (tmp_path / "onbranch" / ".git").mkdir(parents=True)
    (tmp_path / "onbranch" / ".git" / "HEAD").write_text("ref: refs/heads/feature/x\n")
    (tmp_path / "detached" / ".git").mkdir(parents=True)
    (tmp_path / "detached" / ".git" / "HEAD").write_text("0123456789abcdef\n")
    (tmp_path / "plain").mkdir()
    monkeypatch.setattr(_health, "plugin_dir", lambda plugin: tmp_path / plugin)
    assert _health._branch_of("onbranch") == "feature/x"
    assert _health._branch_of("detached") == "0123456"
    assert _health._branch_of("plain") is None
    assert _health._branch_of("missing") is None
    kernel = SimpleNamespace(capabilities=lambda: {"hr": _Cap("onbranch", _Healthy())})
    assert asyncio.run(_health.collect(kernel))["plugins"][0]["branch"] == "feature/x"
