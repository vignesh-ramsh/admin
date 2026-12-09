"""
admin._health
---------------
The one shape the Health page renders, and the code that turns whatever a
capability's `health()` returns into it.

A capability's `async def health() -> dict` is its own business (the kernel only
looks at `ok`). The STANDARD report below is what a plugin returns when it wants
a proper card; every key but `ok` is optional:

    {
      "ok": true,                      # false = down. The only key the kernel reads.
      "status": "ok" | "warning" | "down",   # default: "down" if ok is false, else the worst check
      "summary": "Employees, departments and leave.",   # one line, shown under the name
      "checks": [                      # things that are fine or not
        {"label": "Leave accrual", "status": "ok", "detail": "Last ran 2 h ago", "ms": 12}
      ],
      "metrics": [                     # figures, no verdict
        {"label": "Active employees", "value": 231, "unit": "people", "hint": "As of today"}
      ]
    }

A report in any other shape still works: `ok`/`error` give the status, and the
other keys become metrics, so no plugin has to change for the page to show it.
The result of `collect()` is what `admin_health_report` returns.
"""

from __future__ import annotations

import asyncio
import time
import tomllib
from datetime import datetime, timezone
from typing import Any

import arc

from admin import _plugin_meta
from admin._paths import plugin_dir

STATUSES = ("ok", "warning", "down")
#: Capabilities that are the framework itself (the admin console among them), in the order the page lists
#: them. They are listed apart from the plugins.
SYSTEM_CAPABILITIES = ("gateway", "lineup", "pgdb", "redix", "admin", "relay")
#: A capability that has not answered by now is reported as down; the page must not hang on one.
CHECK_TIMEOUT_SECONDS = 5.0

_MAX_ITEMS = 50
_MAX_TEXT = 500
#: Keys of a report that are not figures, so the legacy fallback does not turn them into metrics.
_RESERVED = {"ok", "status", "summary", "checks", "metrics", "error", "title", "version"}


def worst(statuses: list[str]) -> str:
    if "down" in statuses:
        return "down"
    if "warning" in statuses:
        return "warning"
    return "ok"


def _text(value: Any) -> str:
    return str(value)[:_MAX_TEXT]


def _status(value: Any, default: str = "ok") -> str:
    if isinstance(value, bool):
        return "ok" if value else "down"
    return value if value in STATUSES else default


def _scalar(value: Any) -> str | int | float | bool | None:
    if value is None or isinstance(value, (bool, int, float)):
        return value
    return _text(value)


def _humanize(key: str) -> str:
    words = key.replace("_", " ").strip()
    return words[:1].upper() + words[1:]


def _clean_checks(raw: Any) -> list[dict]:
    out = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or not item.get("label"):
            continue
        check = {"label": _text(item["label"]), "status": _status(item.get("status")), "detail": _text(item.get("detail", ""))}
        ms = item.get("ms")
        if isinstance(ms, (int, float)) and not isinstance(ms, bool):
            check["ms"] = ms
        out.append(check)
        if len(out) >= _MAX_ITEMS:
            break
    return out


def _clean_metrics(raw: Any) -> list[dict]:
    out = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or not item.get("label"):
            continue
        metric = {"label": _text(item["label"]), "value": _scalar(item.get("value"))}
        for key in ("unit", "hint"):
            if item.get(key):
                metric[key] = _text(item[key])
        out.append(metric)
        if len(out) >= _MAX_ITEMS:
            break
    return out


def _legacy_metrics(raw: dict) -> list[dict]:
    """Figures from a report that is not in the standard shape: its scalars, and one level of nested scalars."""
    out: list[dict] = []
    for key, value in raw.items():
        if key in _RESERVED:
            continue
        if isinstance(value, dict):
            out.extend({"label": f"{_humanize(key)} {k.replace('_', ' ')}", "value": _scalar(v)} for k, v in value.items() if not isinstance(v, (dict, list)))
        elif isinstance(value, (list, tuple, set)):
            out.append({"label": _humanize(key), "value": len(value)})
        else:
            out.append({"label": _humanize(key), "value": _scalar(value)})
    return out[:_MAX_ITEMS]


def normalize(raw: Any) -> dict:
    """One capability's `health()` result as {status, summary, checks, metrics, standard}."""
    if not isinstance(raw, dict):
        return {"status": "down", "summary": "", "checks": [{"label": "Health check", "status": "down", "detail": "It returned something other than a report."}], "metrics": [], "standard": False}
    checks = _clean_checks(raw.get("checks"))
    metrics = _clean_metrics(raw.get("metrics"))
    standard = bool(checks or metrics or raw.get("summary") or raw.get("status"))
    ok = raw.get("ok", True)
    error = raw.get("error")
    if error and not any(c["status"] == "down" for c in checks):
        checks.insert(0, {"label": "Health check", "status": "down", "detail": _text(error)})
    if not standard:
        metrics = _legacy_metrics(raw)
    if raw.get("status") in STATUSES:
        status = raw["status"]
    elif ok is False:
        status = "down"
    else:
        status = worst([c["status"] for c in checks])
    if ok is False and status == "ok":
        status = "down"
    return {"status": status, "summary": _text(raw.get("summary", "")), "checks": checks, "metrics": metrics, "standard": standard}


def _version_of(plugin: str) -> str | None:
    path = plugin_dir(plugin) / "plugin.toml"
    try:
        with path.open("rb") as handle:
            return tomllib.load(handle).get("plugin", {}).get("version")
    except (OSError, tomllib.TOMLDecodeError):
        return None


def _branch_of(plugin: str) -> str | None:
    """The git branch the plugin's own repository is on, read from its HEAD file (no git process). A detached
    HEAD gives the short commit; a folder that is not a repository gives None."""
    git = plugin_dir(plugin) / ".git"
    try:
        if git.is_file():  # a worktree or submodule: ".git" is a file naming the real folder
            text = git.read_text().strip()
            git = (git.parent / text.removeprefix("gitdir:").strip()).resolve()
        head = (git / "HEAD").read_text().strip()
    except OSError:
        return None
    if head.startswith("ref:"):
        return head.removeprefix("ref:").strip().removeprefix("refs/heads/") or None
    return head[:7] or None


async def _ask(name: str, instance: Any) -> tuple[Any, float]:
    started = time.perf_counter()
    try:
        raw = await asyncio.wait_for(instance.health(), timeout=CHECK_TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        raw = {"ok": False, "error": f"No answer within {CHECK_TIMEOUT_SECONDS:g} s"}
    except Exception as exc:  # noqa: BLE001 - a broken health() is itself the finding; it is shown, not raised
        raw = {"ok": False, "error": f"{exc.__class__.__name__}: {exc}"}
    return raw, (time.perf_counter() - started) * 1000


async def collect(kernel: Any) -> dict:
    """Ask every capability that has a health hook, side by side, and return the Health page's whole payload."""
    capabilities = kernel.capabilities()
    asked = {name: cap for name, cap in capabilities.items() if callable(getattr(cap.instance, "health", None))}
    answers = await asyncio.gather(*(_ask(name, cap.instance) for name, cap in asked.items()))
    by_name = dict(zip(asked, answers))

    system: list[dict] = []
    plugins: list[dict] = []
    def position(name: str) -> tuple[int, int | str]:
        return (0, SYSTEM_CAPABILITIES.index(name)) if name in SYSTEM_CAPABILITIES else (1, name)

    for name in sorted(capabilities, key=position):
        cap = capabilities[name]
        meta = _plugin_meta.read(cap.plugin)
        card: dict[str, Any] = {
            "capability": name,
            "plugin": cap.plugin,
            "title": meta.title,
            "description": meta.description,
            # the page loads the picture itself, from get_plugin_logo; the number only changes when the file does
            "logo": meta.logo.stat().st_mtime_ns if meta.logo else None,
            # an SVG is an icon: the page draws it in the status colour. A picture (png, jpg, webp) is shown as it is
            "logo_icon": bool(meta.logo and meta.logo.suffix.lower() == ".svg"),
            "version": _version_of(cap.plugin),
            "branch": _branch_of(cap.plugin),
        }
        if name in by_name:
            raw, ms = by_name[name]
            card.update(normalize(raw), reported=True, ms=round(ms), raw=raw if isinstance(raw, dict) else None)
        else:
            card.update(status=None, summary="", checks=[], metrics=[], standard=False, reported=False, ms=None, raw=None)
        (system if name in SYSTEM_CAPABILITIES else plugins).append(card)

    statuses = [c["status"] for c in system + plugins if c["status"]]
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "framework": {"name": "ARC", "version": arc.__version__},
        "status": worst([c["status"] for c in system if c["status"]]),
        "overall": worst(statuses),
        "system": system,
        "plugins": plugins,
    }
