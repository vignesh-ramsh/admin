"""admin._owners
--------------
Which user a request is about, and who owns each session or access key on a page. The rows carry only a user id; the
page wants a name. One grouped lookup for the whole page (never one per row)."""

from __future__ import annotations

import arc


async def find_user(username: str | None, email: str | None, fields: list[str]) -> dict:
    """The user a request names, by username or by email: one of the two. 404 when there is none."""
    if bool(username) == bool(email):
        arc.relay.throw("Name the user by username or by email, one of the two.", code="user_required")
    where = {"username": username.strip().lower()} if username else {"email": email.strip().lower()}
    user = await arc.relay.get("_users", where, fields)
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    return user


#: The user ids whose username or email contains $1, for the search box of a list of sessions or keys.
OWNER_SEARCH_SQL = (
    "\"user\" IN (SELECT id FROM \"_users\" WHERE username ILIKE $1 ESCAPE '\\' OR email ILIKE $1 ESCAPE '\\')"
)


async def owners_of(user_ids: list) -> dict[str, dict]:
    """{user_id: {"username", "email", "full_name"}} for the given ids."""
    ids = sorted({str(i) for i in user_ids})
    if not ids:
        return {}
    rows = await arc.relay.sql('SELECT id, username, email, full_name FROM "_users" WHERE id = ANY($1::uuid[])', ids)
    return {str(r["id"]): {"username": r["username"], "email": r["email"], "full_name": r["full_name"]} for r in rows}
