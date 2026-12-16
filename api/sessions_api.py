"""Session management — admin-scope equivalent of authn's own self-service
`/sessions` endpoint (which only ever shows a caller their OWN sessions)
and its CLI's clear-sessions/prune-sessions commands, reimplemented here
directly. _sessions is a "system": true table with no soft-delete
(docs/arc.MD §3.9) — revoke sets revoked_at; prune is a genuine hard
delete of already-inactive rows, mirroring the CLI exactly."""

import arc

from admin._security import by_of
from admin._owners import owners_of
from admin._pagination import all_of, cursor_page, one_of

#: rows deleted per statement by prune_sessions
_PRUNE_BATCH = 5_000


def _escape_like(value: str) -> str:
    """Same escaping the Query Engine's own `contains` operator does
    (relay/query.py's _escape_like) — not imported since it's two lines
    and internal, same call every other admin module with a raw-SQL
    search already makes."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


#: A session counts as "online" when it was seen this recently.
ONLINE_MINUTES = 5
_STATES = ("active", "expired", "revoked", "online")
_TYPES = ("Fixed", "Extended")


def _state_clause(state: str | None) -> tuple[str, list]:
    if not state:
        return "", []
    if state not in _STATES:
        arc.relay.throw(f"state must be one of {', '.join(_STATES)}", code="bad_state")
    now = arc.tz.utcnow()
    if state == "revoked":
        return "revoked_at IS NOT NULL", []
    if state == "expired":
        return "revoked_at IS NULL AND expires_at <= $1", [now]
    if state == "active":
        return "revoked_at IS NULL AND expires_at > $1", [now]
    return "revoked_at IS NULL AND expires_at > $1 AND last_seen_at >= $2", [now, arc.tz.ago(minutes=ONLINE_MINUTES)]


def _states_clause(state: str | None) -> tuple[str, list]:
    """`state` may name several, comma-separated (any of them)."""
    wanted = [part.strip() for part in (state or "").split(",") if part.strip()]
    return one_of(*[_state_clause(part) for part in wanted])


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_sessions_by_state() -> dict:
    """{"counts": {active, online, expired, revoked: n}} across every session — the filter pills' numbers.
    `online` is a subset of `active`. One scan, each count a FILTER over it."""
    now = arc.tz.utcnow()
    row = await arc.relay.sql_one(
        "SELECT "
        "count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > $1) AS active, "
        "count(*) FILTER (WHERE revoked_at IS NULL AND expires_at > $1 AND last_seen_at >= $2) AS online, "
        "count(*) FILTER (WHERE revoked_at IS NULL AND expires_at <= $1) AS expired, "
        "count(*) FILTER (WHERE revoked_at IS NOT NULL) AS revoked "
        'FROM "_sessions"',
        now,
        arc.tz.ago(minutes=ONLINE_MINUTES),
    )
    return {"counts": {key: row[key] for key in ("active", "online", "expired", "revoked")}}


async def _session_filter(email: str | None, q: str | None, state: str | None, session_type: str | None) -> tuple[dict | None, str, list]:
    """(filters, extra_where, extra_params) for the list's own filter arguments. list_sessions and the bulk
    end-by-filter chunks build their query from this, so the sessions the list shows and the sessions a bulk
    action reaches are one definition."""
    filters = None
    if email:
        user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
        if user is None:
            arc.relay.throw("no such user", status=404, code="not_found")
        filters = {"user": user["id"]}
    if session_type:
        if session_type not in _TYPES:
            arc.relay.throw(f"session_type must be one of {', '.join(_TYPES)}", code="bad_session_type")
        filters = {**(filters or {}), "session_type": session_type}

    extra_where, extra_params = "", []
    if q:
        pattern = f"%{_escape_like(q)}%"
        extra_where = (
            "(ip_address ILIKE $1 ESCAPE '\\' OR "
            "\"user\" IN (SELECT id FROM \"_users\" WHERE email ILIKE $1 ESCAPE '\\'))"
        )
        extra_params = [pattern]
    extra_where, extra_params = all_of((extra_where, extra_params), _states_clause(state))
    return filters, extra_where, extra_params


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_sessions(
    email: str | None = None,
    q: str | None = None,
    after: str | None = None,
    limit: int = 50,
    state: str | None = None,
    session_type: str | None = None,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total}, same shape every
    other list endpoint now returns. `email` is an exact scope (a specific
    user's own sessions); `q` is the admin screen's free-text search — IP
    address, or the owning user's email — via the extra_where hook, since
    matching against another table's column has no Query Engine filter
    operator (docs/arc.MD §3.4). `state` narrows to one of active, expired, revoked,
    or online (active and seen in the last ONLINE_MINUTES), or several of them comma-separated.
    `session_type` is Fixed or Extended. Each row also carries its owner's `user_email` and `user_name`."""
    filters, extra_where, extra_params = await _session_filter(email, q, state, session_type)

    rows, next_cursor, total = await cursor_page(
        "_sessions",
        arc.pgdb.schema("_sessions"),
        fields=["id", "user", "session_type", "expires_at", "revoked_at", "ip_address", "user_agent", "last_seen_at"],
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
            "session_type": r["session_type"],
            "expires_at": r["expires_at"].isoformat(),
            "revoked_at": r["revoked_at"].isoformat() if r["revoked_at"] else None,
            "ip_address": r["ip_address"],
            "user_agent": r["user_agent"],
            "last_seen_at": r["last_seen_at"].isoformat() if r["last_seen_at"] else None,
        }
        for r in rows
    ]
    return {"rows": shaped, "next_cursor": next_cursor, "total": total}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def revoke_session(session_id: str, identity=None) -> dict:
    row = await arc.relay.get("_sessions", session_id, ["id", "revoked_at", "token_hash"])
    if row is None:
        arc.relay.throw("no such session", status=404, code="not_found")
    if row["revoked_at"] is None:
        await arc.relay.save(
            "_sessions", {"id": row["id"], "revoked_at": arc.tz.utcnow()}, by=by_of(identity)
        )
        await arc.authn.invalidate_session_cache(row["token_hash"])
    return {"ok": True}


#: Rows one bulk chunk may take: each session is ended through the same path as a single one.
_BULK_CHUNK_MAX = 200


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def end_sessions_by_filter(
    email: str | None = None,
    q: str | None = None,
    state: str | None = None,
    session_type: str | None = None,
    after: str | None = None,
    limit: int = 100,
    identity=None,
) -> dict:
    """One chunk of "end every session the list's filter matches" (the same filter arguments as list_sessions);
    the page calls it again with `next_cursor` until that is null. Returns {changed, skipped, next_cursor}.

    The filter is evaluated on every chunk, so a session that starts or stops matching meanwhile is handled
    correctly, and ending a session does not move the cursor (it follows expiry time). Only sessions that are
    live are ended, whatever `state` says; the caller's own sessions are left alone, so a bulk run never signs
    you out of the console you are running it from."""
    limit = max(1, min(int(limit), _BULK_CHUNK_MAX))
    filters, extra_where, extra_params = await _session_filter(email, q, state, session_type)
    extra_where, extra_params = all_of((extra_where, extra_params), _state_clause("active"))
    rows, next_cursor, _ = await cursor_page(
        "_sessions",
        arc.pgdb.schema("_sessions"),
        fields=["id", "user", "token_hash"],
        filters=filters,
        order_by=("expires_at", True),
        after=after,
        limit=limit,
        extra_where=extra_where,
        extra_params=extra_params,
        with_total=False,
    )
    owners = await owners_of([r["user"] for r in rows])
    me = (getattr(identity, "email", None) or "").lower()
    by = by_of(identity)
    changed = 0
    skipped = {"yourself": 0, "failed": 0}
    first_error: str | None = None
    for r in rows:
        if me and (owners.get(str(r["user"]), {}).get("email") or "").lower() == me:
            skipped["yourself"] += 1
            continue
        try:
            await arc.relay.save("_sessions", {"id": r["id"], "revoked_at": arc.tz.utcnow()}, by=by)
            await arc.authn.invalidate_session_cache(r["token_hash"])
        except Exception as exc:  # one session's failure must not stop the rest of the chunk
            skipped["failed"] += 1
            first_error = first_error or str(getattr(exc, "detail", None) or exc)
            continue
        changed += 1
    return {"changed": changed, "skipped": skipped, "first_error": first_error, "next_cursor": next_cursor}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def clear_sessions(email: str | None = None, all_users: bool = False, identity=None) -> dict:
    """Never runs unscoped — same rule `arc pgdb clear` and the CLI's own
    clear-sessions already enforce."""
    if not email and not all_users:
        arc.relay.throw("must specify either email or all_users=true", code="scope_required")
    by = by_of(identity)
    # One UPDATE either way (not one save per session): "all_users=True" means EVERY active session,
    # and `revoked` is how many of them were still live.
    if email:
        user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
        if user is None:
            arc.relay.throw("no such user", status=404, code="not_found")
        revoked = await arc.authn.revoke_user_sessions(user["id"], by=by)
    else:
        revoked = await arc.authn.revoke_all_sessions(by=by)
    return {"ok": True, "revoked": revoked}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def prune_sessions(older_than_days: int = 30) -> dict:
    """Deletes sessions already inactive (revoked OR expired — most
    sessions are never explicitly logged out, so expires_at alone has to
    count too) and older than the cutoff. _sessions has no created_at
    (a "system": true table declares only what it needs), so "older than"
    is judged off whichever of revoked_at/expires_at applies — same
    semantics as the CLI's prune-sessions. Done in the database, in batches
    of _PRUNE_BATCH rows (one short statement each, so no long lock and no
    table's worth of ids in memory); `_sessions` has no relay hooks, and the
    audit trigger fires for these deletes like for any other."""
    cutoff = arc.tz.ago(days=older_than_days)
    deleted = 0
    while True:
        rows = await arc.relay.sql(
            'DELETE FROM "_sessions" WHERE id IN ('
            'SELECT id FROM "_sessions" WHERE revoked_at < $1 OR expires_at < $1 LIMIT $2) RETURNING id',
            cutoff,
            _PRUNE_BATCH,
        )
        deleted += len(rows)
        if len(rows) < _PRUNE_BATCH:
            return {"ok": True, "deleted": deleted}
