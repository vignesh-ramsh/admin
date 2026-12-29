"""
admin — ARC provider plugin: the admin backend (Architecture follow-up to
docs/arc.MD §7's Phase 5).

Deliberately self-contained, by explicit instruction: every management
surface it needs (schema/patch builder, generic data browser, user/role/
session/access-key management, health dashboard) is implemented ENTIRELY
inside this plugin, calling only already-public capabilities
(arc.relay.*, arc.pgdb.*, arc.authn.* the exported capability instance,
arc.health.*) — zero code changes to relay/pgdb/authn/gateway. Where
authn's own CLI (plugins/authn/authn/cli.py) has logic admin also needs
(password hashing/strength, token/prefix generation), admin reimplements
it directly against the same libraries (argon2-cffi, zxcvbn) and the same
documented formats (authn's KEY_PREFIX_LEN=12) — token hashing itself calls
the shared arc.hash(), so it's not even a reimplementation there — rather
than importing authn's internal module — the safety nets that actually
matter (has_roles validation, cache invalidation, audit trail) are
TABLE-level hooks/triggers authn already registered at ITS OWN boot time
(authn/hooks/_users.py, _access_keys.py) — they fire on any
arc.relay.save()/delete() call against those tables regardless of which
plugin makes it, so admin gets them for free by writing through Relay,
never through raw SQL.

requires=["relay", "gateway", "authn"] — a deliberate hardening of the
original roadmap's "optional_requires: authn (gates write-endpoints
only)": nearly this entire plugin (user/role/session/access-key
management, and RBAC for everything else) is meaningless without authn
installed, so making it a hard dependency is more honest than pretending
there's a useful authn-less mode.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

CAPABILITY = "admin"

# The route the admin SPA is served under (arc.gateway.mount_spa). Must
# match the Vite build's `base` in admin/ui/vite.config.ts exactly, or the
# built index.html's asset URLs (/admin-desk/assets/...) won't resolve
# through the mount. admin/ui/ is a from-scratch, separately designed
# replacement for the original admin-desk SPA (since removed) — same
# name and route restored on purpose, so every place that already refers
# to "admin/ui" or "/admin-desk" (docs, arc new-plugin's scaffold text,
# arc build's own ui/ discovery convention below) stayed correct with no
# changes needed anywhere else.
UI_PREFIX = "admin"

#: The project's own guide (arc-guide/site, made by arc-guide/build.py), served to Superusers only.
GUIDE_PREFIX = "docs"


class AdminProvider:
    """Deliberately thin — almost all of admin's actual logic lives in its
    whitelisted api/ functions (loaded via relay.register_api below), which
    call arc.relay/arc.pgdb/arc.authn directly. This class exists mainly
    to hold the real Kernel instance register(kernel) receives, so
    admin._paths' plugin-existence check has something authoritative to
    call (there's no separate arc.kernel capability — the Kernel is the
    container, not something a plugin exports, docs/arc.MD §3.1)."""

    def __init__(self, kernel: Any) -> None:
        self._kernel = kernel

    def list_installed_plugins(self) -> list[str]:
        """PLUGIN names, not capability names — the two are equal for every
        in-tree plugin today, but plugin.toml allows them to differ, and
        everything admin does with this list (audit tables `_audit_{plugin}`,
        `plugins/<name>/<name>/` schema paths) is keyed by plugin name."""
        return sorted({cap.plugin for cap in self._kernel.capabilities().values()})

    async def collect_health(self) -> dict:
        """Every capability's health(), normalised (admin._health), for admin_health_report."""
        from admin import _health

        return await _health.collect(self._kernel)

    async def health(self) -> dict:
        return {"ok": True, "checks": [{"label": "API", "status": "ok", "detail": "Serving requests"}]}


def _mount_guide(kernel: Any, gateway: Any) -> None:
    """Serve the project's guide at /docs, if the project has one. A rebuild is picked up without a restart;
    only the first build needs one, as the folder is looked for at boot."""
    if kernel.project_root is None:
        return
    guide = Path(kernel.project_root) / "arc-guide"
    if (guide / "site" / "index.html").is_file():
        gateway.mount_spa(guide / "site", prefix=GUIDE_PREFIX, trailing_slash=True)
        gateway.protect_spa(GUIDE_PREFIX, roles=["Superuser"])
    elif (guide / "build.py").is_file():
        kernel.advise(
            f"admin: the guide is not built, so /{GUIDE_PREFIX} will 404 - run "
            f"`.venv/bin/python arc-guide/build.py` and restart."
        )


def register(kernel: Any) -> None:
    provider = AdminProvider(kernel)
    kernel.export(
        CAPABILITY,
        provider,
        requires=["relay", "gateway", "authn", "filer", "pgdb"],
        optional_requires=[],
    )

    relay = kernel.get("relay")
    pgdb = kernel.get("pgdb")
    # Bulk import/export job-tracking tables (_data_import_job/_row,
    # _data_export_job) — the one place admin owns its own schema rather
    # than only ever writing through tables other plugins declare. A
    # direct pgdb requirement (not just transitive through relay) since
    # this is a real, direct dependency now, not an implementation detail.
    pgdb.register_model(Path(__file__).parent.parent / "schemas")
    # admin/api/*.py used to cross-import a shared _pagination.py helper
    # via `from admin.api._pagination import ...` — a real absolute
    # import, not just relay's own by-path directory scan — which only
    # resolved because api/ also happened to sit inside admin/'s own
    # package dir. _pagination.py now lives at admin/_pagination.py
    # instead (a genuine top-level module of the real package, so it
    # stays importable as `admin._pagination` no matter where api/
    # itself is on disk), which is what let api/ move out here too,
    # matching every other plugin's api/hooks/schemas/patches/tasks
    # (arc.MD §6).
    relay.register_api(Path(__file__).parent.parent / "api")
    relay.register_tasks(Path(__file__).parent.parent / "tasks")

    # Serve the built admin SPA (/admin), if built. The
    # dist/ directory is a build artifact (gitignored) — a fresh checkout
    # that hasn't built the UI yet has no dist/, and mount_spa hard-errors
    # on a missing dir by design (docs/arc.MD §3.3's boot-time-not-request-
    # time posture). So admin checks for it first and just skips the mount
    # (with a boot advisory) when absent, rather than refusing to boot the
    # whole plugin — the API surface above is fully usable without the UI.
    # `arc build` builds it automatically (its ui/ discovery convention —
    # see arc/cli.py's _build_frontends — needs no per-plugin wiring,
    # every plugin's `<plugin>/ui/` is picked up the same way as long as
    # it has a package.json); `cd plugins/admin/admin/ui && yarn install
    # && yarn build` works too for a one-off manual build.
    gateway = kernel.get("gateway")
    _mount_guide(kernel, gateway)
    ui_dist = Path(__file__).parent / "ui" / "dist"
    if ui_dist.is_dir():
        gateway.mount_spa(ui_dist, prefix=UI_PREFIX)
        # The admin SPA assumes an authenticated caller throughout (it carries no sign-in UI of
        # its own — that's authn's /authn, a separate standalone bundle by design, see docs/
        # arc.MD's login-page split). An unauthenticated GET here is gateway's job to catch and
        # send elsewhere, not this bundle's: gateway.protect_spa redirects it to the site's login
        # page (authn's, once installed — admin requires authn, so it always is) instead of
        # serving the shell. Everything in it is for Superusers, so anybody else gets 403, not an empty console.
        gateway.protect_spa(UI_PREFIX, roles=["Superuser"])
    else:
        kernel.advise(
            f"admin: UI not built — /{UI_PREFIX} will 404 until you run `arc build -p admin` "
            f"(or `cd plugins/admin/admin/ui && yarn install && yarn build` directly). "
            f"The admin API endpoints are unaffected."
        )
