"""Events — everything registered that runs when something happens: table hooks (relay), event-bus events with
their subscribers (arc.events), and the signals that push `system.reload` into running processes. The same three
parts `arc events` prints, read from the process serving this request, so it shows what this gateway has loaded.

Read-only. It reports what is REGISTERED, never how often a handler ran (that only exists inside a running process
and differs between the gateway, each lineup worker and the CLI)."""

from pathlib import Path

import arc


def _relative(path: str | None, root: Path | None) -> str | None:
    """A handler's file shown relative to the project, so a plugin checked out elsewhere does not leak the
    machine's folder layout into the browser. Paths outside the project are kept whole."""
    if not path or root is None:
        return path
    try:
        return str(Path(path).resolve().relative_to(root.resolve()))
    except ValueError:
        return path


def _project_root() -> Path | None:
    try:
        from arc.runtime import find_project_root

        return find_project_root()
    except Exception:  # no project marker: show absolute paths rather than fail the page
        return None


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"], trace=False)
async def get_event_registry() -> dict:
    """{hooks, events, pushed}.

    hooks    [{table, event, handler, plugin, file, line, position}] in run order, or null when the relay plugin
             is not enabled (or too old to list them): "unknown", never "none".
    events   [{name, declared, plugin, doc, payload[], subscribers[{plugin, handler}]}] sorted by name. `declared`
             is false for a name somebody subscribed to that no plugin declared.
    pushed   {signal, event, sent_by, stamps[]}: the OS signal and the reload-stamp capabilities that fire
             `event` in a running process."""
    root = _project_root()
    relay = getattr(arc, "relay", None)
    hooks = None
    if relay is not None and hasattr(relay, "hooks"):
        hooks = [{**row, "file": _relative(row.get("file"), root)} for row in relay.hooks()]
    return {"hooks": hooks, "events": arc.events.catalog(), "pushed": arc.events.pushed_signals()}
