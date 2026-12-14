"""admin._branding: the name and logo the console shows on its sign-in page and in its sidebar.

Two settings hold them (an administrator changes them in Settings, no restart needed):

  * `admin_console_name`: shown as the title of the sign-in page and at the top of the sidebar.
  * `admin_logo`: the picture beside it, as a path on this site (for example the address of a public file uploaded
    in Filer, `/files/pub_...`) or a full `http(s)://` address. Empty keeps ARC's own logo. A logo from another site
    must be allowed by the page's Content-Security-Policy (img-src); one served by this site always is.
"""

from __future__ import annotations

import arc

CONSOLE_NAME_KEY = "admin_console_name"
LOGO_KEY = "admin_logo"
DEFAULT_CONSOLE_NAME = "ARC Console"
MAX_NAME_LENGTH = 60


def clean_name(value: object) -> str:
    """The console name as the page shows it: one line, no control characters, at most 60 characters. Empty falls
    back to the default so the page is never left without a title."""
    text = " ".join(str(value or "").split())
    text = "".join(ch for ch in text if ch.isprintable())[:MAX_NAME_LENGTH].strip()
    return text or DEFAULT_CONSOLE_NAME


def clean_logo(value: object) -> str:
    """The logo address, or "" when it is empty or not one the page may use: a path on this site (not `//host`,
    which a browser reads as another site) or an `http(s)://` address. A `data:` or `javascript:` address, spaces and
    control characters are refused, so the value is always safe to put in an <img src>."""
    text = str(value or "").strip()
    if not text or "\\" in text or any(ch.isspace() or ord(ch) < 32 for ch in text):
        return ""
    if text.startswith("/") and not text.startswith("//"):
        return text
    if text.lower().startswith(("https://", "http://")):
        return text
    return ""


def current() -> dict:
    """{company_name, logo_url} as the page should show them right now."""
    return {
        "company_name": clean_name(arc.settings.get(CONSOLE_NAME_KEY)),
        "logo_url": clean_logo(arc.settings.get(LOGO_KEY)),
    }
