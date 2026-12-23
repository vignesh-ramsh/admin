"""Access-key management — admin-scope equivalent of authn's own
`/access-keys` self-service endpoints and its CLI's clear/prune-access-key
commands. The two safety rules authn's own create_access_key enforces
(scopes must be a subset of the owning user's has_roles; scopes may never
include the Superuser/"*" full-bypass) are reimplemented directly here,
same reasoning as sessions_api/users_api — a leaked API key must never be
able to carry the full-role bypass a session can."""

import arc
from pgdb.validation import ValidationError

from admin._security import has_roles_subset, new_access_key
from admin._owners import owners_of
from admin._pagination import all_of, cursor_page, one_of


def _escape_like(value: str) -> str:
    """Same escaping the Query Engine's own `contains` operator does
    (relay/query.py's _escape_like) — not imported since it's two lines
    and internal, same call every other admin module with a raw-SQL
    search already makes."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


#: A key counts as "expiring" when it ends within this many days.
EXPIRING_DAYS = 7
_STATES = ("active", "expiring", "expired", "revoked")


def _state_clause(state: str | None) -> tuple[str, list]:
    if not state:
        return "", []
    if state not in _STATES:
        arc.relay.throw(f"State must be one of {', '.join(_STATES)}.", code="bad_state")
    now = arc.tz.utcnow()
    if state == "revoked":
        return "revoked_at IS NOT NULL", []
    if state == "expired":
        return "revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= $1", [now]
    if state == "active":
        return "revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $1)", [now]
    return "revoked_at IS NULL AND expires_at > $1 AND expires_at <= $2", [now, arc.tz.add(days=EXPIRING_DAYS)]


def _states_clause(state: str | None) -> tuple[str, list]:
    """`state` may name several, comma-separated (any of them)."""
    wanted = [part.strip() for part in (state or "").split(",") if part.strip()]
    return one_of(*[_state_clause(part) for part in wanted])


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_keys_by_state() -> dict:
    """{"counts": {active, expiring, expired, revoked: n}} across every key — the filter pills' numbers.
    As with `state`, `active` includes the `expiring` ones (a subset of it); expired and revoked are apart."""
    now = arc.tz.utcnow()
    row = await arc.relay.sql_one(
        "SELECT "
        "count(*) FILTER (WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $1)) AS active, "
        "count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > $1 AND expires_at <= $2) AS expiring, "
        "count(*) FILTER (WHERE revoked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= $1) AS expired, "
        "count(*) FILTER (WHERE revoked_at IS NOT NULL) AS revoked "
        'FROM "_access_keys"',
        now,
        arc.tz.add(days=EXPIRING_DAYS),
    )
    return {"counts": {key: row[key] for key in ("active", "expiring", "expired", "revoked")}}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_keys_by_scope() -> dict:
    """{scope: live_key_count} across EVERY key that can still be used (not revoked, not expired).
    Roles' delete check uses it ("no key is scoped to it"). Same one-grouped-query approach as
    count_users_by_role, for the same reason."""
    rows = await arc.relay.sql(
        'SELECT scope, count(*) AS keys FROM "_access_keys", '
        "jsonb_array_elements_text(CASE WHEN jsonb_typeof(scopes) = 'array' THEN scopes ELSE '[]'::jsonb END) AS scope "
        "WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $1) GROUP BY scope",
        arc.tz.utcnow(),
    )
    return {row["scope"]: row["keys"] for row in rows}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_access_keys(
    email: str | None = None,
    q: str | None = None,
    after: str | None = None,
    limit: int = 50,
    state: str | None = None,
    scope: str | None = None,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total}, same shape every
    other list endpoint now returns. `email` is an exact scope (a specific
    user's own keys); `scope` keeps keys whose scopes include that role; `q` is the admin screen's free-text search — label,
    key prefix, or the owning user's email — via the extra_where hook,
    since matching against another table's column has no Query Engine
    filter operator (docs/arc.MD §3.4). `state` narrows to one of active, expiring (active and
    ending within EXPIRING_DAYS), expired or revoked, or several comma-separated. Each row also carries
    its owner's `user_email` and `user_name`."""
    filters = None
    if email:
        user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
        if user is None:
            arc.relay.throw("User not found.", status=404, code="not_found")
        filters = {"user": user["id"]}

    extra_where, extra_params = "", []
    if q:
        pattern = f"%{_escape_like(q)}%"
        extra_where = (
            "(label ILIKE $1 ESCAPE '\\' OR key_prefix ILIKE $1 ESCAPE '\\' OR "
            "\"user\" IN (SELECT id FROM \"_users\" WHERE email ILIKE $1 ESCAPE '\\'))"
        )
        extra_params = [pattern]
    extra_where, extra_params = all_of((extra_where, extra_params), _states_clause(state))
    if scope:
        extra_where, extra_params = all_of((extra_where, extra_params), ("COALESCE(scopes ? $1, false)", [scope]))

    rows, next_cursor, total = await cursor_page(
        "_access_keys",
        arc.pgdb.schema("_access_keys"),
        fields=["id", "user", "key_prefix", "label", "scopes", "allowed_ips", "expires_at", "last_used_at", "revoked_at", "created_by"],
        filters=filters,
        order_by=("expires_at", True),
        after=after,
        limit=limit,
        extra_where=extra_where,
        extra_params=extra_params,
    )
    owners = await owners_of([r["user"] for r in rows])
    shaped = [
        {
            "id": str(r["id"]),
            "user": str(r["user"]),
            "user_email": owners.get(str(r["user"]), {}).get("email"),
            "user_name": owners.get(str(r["user"]), {}).get("full_name"),
            "created_by": r["created_by"],
            "key_prefix": r["key_prefix"],
            "label": r["label"],
            "scopes": r["scopes"],
            "allowed_ips": r["allowed_ips"],
            "expires_at": r["expires_at"].isoformat() if r["expires_at"] else None,
            "last_used_at": r["last_used_at"].isoformat() if r["last_used_at"] else None,
            "revoked_at": r["revoked_at"].isoformat() if r["revoked_at"] else None,
        }
        for r in rows
    ]
    return {"rows": shaped, "next_cursor": next_cursor, "total": total}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def create_access_key(
    email: str,
    scopes: list[str] | None = None,
    label: str | None = None,
    expires_in_days: int | None = None,
    allowed_ips: list[str] | None = None,
    identity=None,
) -> dict:
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id", "has_roles"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    scopes = list(scopes or [])

    if "Superuser" in scopes or "*" in scopes:
        arc.relay.throw(
            "Access key scopes may never include Superuser or '*'.",
            status=400,
            code="scope_forbidden",
        )
    if not has_roles_subset(scopes, user.get("has_roles")):
        arc.relay.throw(
            "Scopes must be a subset of the user's has_roles.", status=400, code="invalid_scopes"
        )

    raw_key, prefix, key_hash = new_access_key()
    expires_at = arc.tz.add(days=expires_in_days) if expires_in_days else None
    try:
        row = await arc.relay.save(
            "_access_keys",
            {
                "user": user["id"],
                "key_prefix": prefix,
                "key_hash": key_hash,
                "label": label,
                "scopes": scopes,
                "allowed_ips": allowed_ips,
                "expires_at": expires_at,
            },
        )
    except ValidationError as exc:
        # key_prefix/key_hash are both unique, generated from 32 random
        # bytes — a collision is astronomically unlikely, but if it ever
        # happens the caller should get a clean "try again", not a raw 500.
        arc.relay.throw("Could not create the access key. Try again.", status=409, code="key_collision")
    # Shown exactly once — only the hash is ever persisted or logged again.
    return {"key": raw_key, "key_prefix": prefix, "id": str(row["id"])}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def update_access_key_ips(key_prefix: str, allowed_ips: list[str], identity=None) -> dict:
    """Replaces the key's own IP list; an empty one removes it. authn's _access_keys hook checks the entries and
    clears the key's cache entry, so the new list applies from the next request."""
    row = await arc.relay.get("_access_keys", {"key_prefix": key_prefix}, ["id"])
    if row is None:
        arc.relay.throw("Access key not found.", status=404, code="not_found")
    saved = await arc.relay.save(
        "_access_keys", {"id": row["id"], "allowed_ips": allowed_ips}, output=["allowed_ips"]
    )
    return {"ok": True, "allowed_ips": saved["allowed_ips"]}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def revoke_access_key(key_prefix: str, identity=None) -> dict:
    row = await arc.relay.get(
        "_access_keys", {"key_prefix": key_prefix}, ["id", "revoked_at", "key_prefix"]
    )
    if row is None:
        arc.relay.throw("Access key not found.", status=404, code="not_found")
    if row["revoked_at"] is None:
        await arc.relay.save(
            "_access_keys", {"id": row["id"], "revoked_at": arc.tz.utcnow()}
        )
        await arc.authn.invalidate_access_key_cache(row["key_prefix"])
    return {"ok": True}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def clear_access_keys(
    email: str | None = None, all_users: bool = False, identity=None
) -> dict:
    if not email and not all_users:
        arc.relay.throw("Must specify either email or all_users=true.", code="scope_required")
    filters = {"revoked_at": {"is_null": True}}
    if email:
        user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
        if user is None:
            arc.relay.throw("User not found.", status=404, code="not_found")
        filters["user"] = user["id"]
    # Correctness-critical: "all_users=True" means revoke EVERY active key —
    # under-fetching here would silently leave some keys still valid.
    rows = await arc.relay.list(
        "_access_keys", filters=filters, fields=["id", "key_prefix"], limit=None
    )
    for r in rows:
        await arc.relay.save("_access_keys", {"id": r["id"], "revoked_at": arc.tz.utcnow()})
        await arc.authn.invalidate_access_key_cache(r["key_prefix"])
    return {"ok": True, "revoked": len(rows)}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def prune_access_keys(older_than_days: int = 30) -> dict:
    cutoff = arc.tz.ago(days=older_than_days)
    # The cutoff comparison itself runs in Postgres now, not in Python
    # after an unbounded fetch — `limit=None` used to mean "every row in
    # the table," not "every row past the cutoff." any_of is relay's own
    # bounded OR escape hatch (relay/query.py), the same mechanism
    # save_rows_bulk_by_filter/delete_rows_by_filter already use for a
    # "resolve the matching ids, then act" pair.
    rows = await arc.relay.list(
        "_access_keys",
        fields=["id"],
        filters={
            "any_of": [
                {"revoked_at": {"lt": cutoff}},
                {"expires_at": {"lt": cutoff}},
            ]
        },
        limit=None,
    )
    to_delete = [r["id"] for r in rows]
    if to_delete:
        await arc.relay.delete_many("_access_keys", to_delete)
    return {"ok": True, "deleted": len(to_delete)}
