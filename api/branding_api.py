"""The console's name and logo. Public on purpose: the sign-in page shows them before anyone has signed in."""

import arc

from admin import _branding


@arc.relay.whitelist(methods=["GET"], roles=["Guest"], trace=False)
async def get_branding() -> dict:
    """{company_name, logo_url}; logo_url is "" when ARC's own logo is to be used."""
    return _branding.current()
