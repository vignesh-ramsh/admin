"""A plugin's logo, for the Health page's cards."""

import arc

from admin import _plugin_meta
from admin._paths import require_known_plugin


@arc.relay.whitelist(methods=["GET"], roles=["Superuser"], trace=False)
async def get_plugin_logo(plugin: str, v: int = 0):
    """The plugin's logo picture, 404 when it has none. `v` is the file's version number from the Health report: it
    is ignored here and only makes the address change when the picture does, so the browser may keep it for an hour. Served so the browser can never run it as a page: an SVG
    is only ever drawn through <img>, and the response is sandboxed and not sniffed on top of that."""
    from gateway.request import FileResponse

    require_known_plugin(plugin)  # the name never reaches the filesystem unless it is an installed plugin
    logo = _plugin_meta.find_logo(plugin)
    if logo is None:
        arc.relay.throw("this plugin has no logo", status=404, code="no_plugin_logo")
    return FileResponse(
        path=logo,
        media_type=_plugin_meta.LOGO_EXTENSIONS[logo.suffix.lower()],
        headers={
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
            "X-Content-Type-Options": "nosniff",
            # the page asks with the file's modified time (?v=), so a changed logo is fetched anew at once
            "Cache-Control": "private, max-age=3600",
        },
    )

