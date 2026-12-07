"""Health dashboard. `admin_health` is a thin passthrough onto arc.health.check()
(each capability's own health() as it returned it; the classic UI reads this).
`admin_health_report` is the same questions asked in one standard shape — see
admin/_health.py for that shape and for how a plugin opts in to a richer card."""

import arc

from admin import _health


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"], trace=False)
async def admin_health() -> dict:
    return await arc.health.check()


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"], trace=False)
async def admin_health_report() -> dict:
    """{checked_at, framework, status, overall, system[], plugins[]}; each card is
    {capability, plugin, version, status, summary, checks[], metrics[], standard, reported, ms, raw}."""
    return await arc.admin.collect_health()
