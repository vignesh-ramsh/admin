"""admin._owners
--------------
Who owns each session or access key on a page. The rows carry only a user id; the page wants a name.
One grouped lookup for the whole page (never one per row)."""

from __future__ import annotations

import arc


async def owners_of(user_ids: list) -> dict[str, dict]:
    """{user_id: {"email", "full_name"}} for the given ids."""
    ids = sorted({str(i) for i in user_ids})
    if not ids:
        return {}
    rows = await arc.relay.sql('SELECT id, email, full_name FROM "_users" WHERE id = ANY($1::uuid[])', ids)
    return {str(r["id"]): {"email": r["email"], "full_name": r["full_name"]} for r in rows}
