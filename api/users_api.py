"""User management — the HTTP-reachable equivalent of authn's own
`arc authn create-user/set-status/add-role/remove-role/set-password` CLI
commands, reimplemented directly here (per this plugin's explicit
self-containment) against arc.relay.save/get/list and arc.authn's already-
public capability methods (min_password_score, invalidate_session_cache).

Every _users write below fires authn's own after_save cache-invalidation
hook, has_roles-exists validate hook, and username validate hook
(authn/hooks/_users.py) — those are registered against the TABLE at
authn's own boot time, so they run regardless of which plugin calls
arc.relay.save("_users", ...). Password hashing/strength live in
admin/_security.py. created_by/updated_by (and, via authn's own audit
trigger, _audit_authn.changed_by) are filled in by relay itself from the
signed-in caller — no write here names who did it.

REQUIRES authn's _users/_roles/_sessions/_access_keys to have been
migrated with the created_by/updated_by columns added in this same
change (schemas/_users.json etc.) — every write here will raise a raw
UndefinedColumnError until `arc pgdb migrate -p authn` has been run."""

import asyncio
import ipaddress
import secrets
from datetime import datetime, timezone

import arc
from pgdb.validation import ValidationError

from admin._security import PasswordTooLongError, check_password_strength
from admin._pagination import cursor_page

# Matches authn's own SUPERUSER_ROLE_NAME constant exactly (authn/authn/__init__.py)
# — an ordinary _roles row, nothing magic about the string itself.
SUPERUSER_ROLE_NAME = "Superuser"

_USER_LIST_FIELDS = [
    "id",
    "email",
    "username",
    "full_name",
    "status",
    "has_roles",
    "max_sessions",
    "allowed_ips",
    "failed_login_count",
    "locked_until",
    "last_login_at",
    "theme",
    "enable_mfa",
    "signing_public_key",
    "created_by",
    "updated_by",
]
# password_hash is never in this list: a hash is not shown or sent to the browser, even to a Superuser.
# signing_public_key IS fetched (it's not secret — a public key, by definition), but only to compute
# _signing_key_fingerprint below; _shape_user replaces it with the fingerprint before a row ever leaves
# this module, same "show a fingerprint, not the raw value" call the design settled on — nothing to gain
# the browser seeing the real key, and a fingerprint is cheap to compute fresh on every read.


def _signing_key_fingerprint(public_key: str | None) -> str | None:
    """A short, stable, SSH-fingerprint-style display value for a
    signing key, or None if the user has never enrolled one. arc.hash
    is a deterministic SHA-256 (arc/crypto.py), so this needs no column
    of its own — cheap to recompute on every read."""
    return arc.hash(public_key)[:16] if public_key else None


def _validate_allowed_ips(allowed_ips: list[str] | None) -> list[str] | None:
    """Same shape authn's own `_ip_allowed` (authn/authn/__init__.py)
    parses at request time — a plain IP or a CIDR network. Rejected here,
    before ever being written, rather than silently accepted and only
    discovered broken the next time someone actually tries to log in from
    that address."""
    if allowed_ips is None:
        return None
    cleaned = []
    for entry in allowed_ips:
        entry = entry.strip()
        if not entry:
            continue
        try:
            ipaddress.ip_network(entry, strict=False) if "/" in entry else ipaddress.ip_address(
                entry
            )
        except ValueError:
            arc.relay.throw(f"'{entry}' is not a valid IP address or CIDR range.", code="invalid_ip")
        cleaned.append(entry)
    return cleaned


def _escape_like(value: str) -> str:
    """Same escaping the Query Engine's own `contains` operator does
    (relay/query.py's _escape_like) — a search value that happens to
    contain a literal '%'/'_' shouldn't silently become a wildcard. Not
    imported from relay.query since it's two lines and internal — same
    call filer_admin_api.py's own copy already makes."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _guard_last_superuser(user_id, *, why: str) -> None:
    """Somebody must stay able to sign in as Superuser: refuse a change that would leave no OTHER
    active holder of the role.

    The holders' rows are locked until this call's transaction ends. Without that, two Superusers removing each
    other at the same moment would each still count the other one. The second one waits here, and then finds the
    rows as the first one left them. (NO KEY: they can still sign in meanwhile.)"""
    holders = await arc.relay.sql(
        'SELECT id FROM "_users" WHERE COALESCE(has_roles ? $1, false) AND status = \'Active\' ORDER BY id FOR NO KEY UPDATE',
        SUPERUSER_ROLE_NAME,
    )
    if all(str(row["id"]) == str(user_id) for row in holders):
        arc.relay.throw(
            f"{why} — they are the only active Superuser. Make someone else a Superuser first.",
            status=400,
            code="last_superuser",
        )


def _is_self(identity, user: dict) -> bool:
    return identity is not None and (identity.email or "").lower() == (user.get("email") or "").lower()


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_user_emails() -> list[dict]:
    """Genuinely every user's {id, email} — the id -> email lookup Sessions
    and Access Keys' own list pages need to show a human-readable owner
    instead of a raw UUID, now that list_users itself is cursor-paginated
    (a page-1-only fetch would silently mislabel any user past the first
    page as its bare id). Only two narrow columns, unbounded — same
    "genuinely need every row for a lookup, and it's cheap" reasoning
    list_roles's own docstring already gives for _roles."""
    return await arc.relay.list("_users", fields=["id", "email"], order_by=["email"], limit=None)


#: Every status the LIST/filter/count surfaces may show, including "Flagged" — a user never gets there
#: through set_status (that endpoint's own check below is a separate, narrower literal on purpose: only
#: the signing-key incident path in authn's verify_mfa ever sets it) but an admin still needs to see,
#: filter to, and count accounts the system has flagged on its own.
_STATUSES = ("Active", "Inactive", "Locked", "Flagged")
#: "has no role": no value, a value that is not an array, or an empty array.
_NO_ROLE_SQL = "(has_roles IS NULL OR jsonb_typeof(has_roles) <> 'array' OR jsonb_array_length(has_roles) = 0)"


async def _active_session_counts(user_ids: list) -> dict[str, int]:
    """{user_id: live sessions} for the given users in ONE grouped query. "Live" is the
    `active` state of list_sessions: not revoked and not expired."""
    if not user_ids:
        return {}
    rows = await arc.relay.sql(
        'SELECT "user", count(*) AS n FROM "_sessions" '
        'WHERE revoked_at IS NULL AND expires_at > $1 AND "user" = ANY($2::uuid[]) GROUP BY "user"',
        arc.tz.utcnow(),
        [str(i) for i in user_ids],
    )
    return {str(row["user"]): row["n"] for row in rows}


def _shape_user(row: dict, sessions: dict[str, int]) -> dict:
    shaped = {**row, "id": str(row["id"]), "active_sessions": sessions.get(str(row["id"]), 0)}
    shaped["signing_key_fingerprint"] = _signing_key_fingerprint(shaped.pop("signing_public_key", None))
    return shaped


def _user_filter(
    role: str | None, q: str | None, status: str | None, no_role: bool, not_role: str | None
) -> tuple[dict | None, str, list]:
    """(filters, extra_where, extra_params) for the list's own filter arguments. list_users and the bulk-by-filter
    chunks both build their query from this, so "the users this list shows" and "the users a bulk action touches"
    are one definition."""
    extra_clauses: list[str] = []
    extra_params: list = []
    if role:
        extra_params.append(role)
        extra_clauses.append(f"COALESCE(has_roles ? ${len(extra_params)}, false)")
    if not_role:
        extra_params.append(not_role)
        extra_clauses.append(f"NOT COALESCE(has_roles ? ${len(extra_params)}, false)")
    if no_role:
        extra_clauses.append(_NO_ROLE_SQL)
    if q and q.strip():
        extra_params.append(f"%{_escape_like(q.strip())}%")
        n = len(extra_params)
        extra_clauses.append(
            f"(email ILIKE ${n} ESCAPE '\\' OR full_name ILIKE ${n} ESCAPE '\\' OR username ILIKE ${n} ESCAPE '\\')"
        )
    filters = None
    if status:
        wanted = [part.strip() for part in status.split(",") if part.strip()]
        if not wanted or any(part not in _STATUSES for part in wanted):
            arc.relay.throw(f"Status must be one of {', '.join(_STATUSES)}.", code="bad_status")
        filters = {"status": wanted[0] if len(wanted) == 1 else {"in": wanted}}
    return filters, " AND ".join(extra_clauses), extra_params


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_users(
    role: str | None = None,
    q: str | None = None,
    after: str | None = None,
    limit: int = 50,
    status: str | None = None,
    no_role: bool = False,
    not_role: str | None = None,
) -> dict:
    """Cursor-paginated by email — {rows, next_cursor, total}, same shape every
    other cursor-paginated list endpoint returns (admin._pagination.cursor_page).
    Each row carries `active_sessions` (live sessions, counted for the page in one query).

    Everything but `status` goes through the extra_where hook, because role membership
    (`has_roles` is a JSONB array — no Query Engine filter operator for that, docs/arc.MD §3.4)
    needs the `?` "does this array contain this string" operator:
      `role`      holds this role
      `not_role`  does NOT hold this role (the "add people to a role" picker)
      `no_role`   holds no role at all
      `q`         text in the email, name or username, any case
      `status`    Active, Inactive or Locked (comma-separated for several)"""
    filters, extra_where, extra_params = _user_filter(role, q, status, no_role, not_role)

    rows, next_cursor, total = await cursor_page(
        "_users",
        arc.pgdb.schema("_users"),
        fields=_USER_LIST_FIELDS,
        filters=filters,
        order_by=("email", False),
        after=after,
        limit=limit,
        extra_where=extra_where,
        extra_params=extra_params,
    )
    sessions = await _active_session_counts([r["id"] for r in rows])
    return {"rows": [_shape_user(r, sessions) for r in rows], "next_cursor": next_cursor, "total": total}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_user(user_id: str) -> dict:
    """One user, shaped like a list_users row. The page opens a user it may not have loaded
    (a link from a role or a session), so it asks for it by id."""
    rows = await arc.relay.list("_users", fields=_USER_LIST_FIELDS, filters={"id": user_id}, limit=1)
    if not rows:
        arc.relay.throw("User not found.", status=404, code="not_found")
    sessions = await _active_session_counts([rows[0]["id"]])
    return _shape_user(rows[0], sessions)


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_users_by_status() -> dict:
    """{"counts": {Active, Inactive, Locked: n}} across every user — the filter pills' numbers.
    Every status is present, zero when nobody has it."""
    rows = await arc.relay.sql('SELECT status, count(*) AS n FROM "_users" GROUP BY status')
    counts = {status: 0 for status in _STATUSES}
    for row in rows:
        if row["status"] in counts:
            counts[row["status"]] = row["n"]
    return {"counts": counts}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_users_by_role() -> dict:
    """{role_name: member_count} across EVERY user — Roles' own list page
    shows each role's member count, which genuinely needs the full table
    (a per-page count would undercount) — split out from list_users
    specifically so THAT endpoint's own pagination can stay real
    pagination, not a special "give me everything" escape hatch. JSONB
    array membership has no Query Engine filter/group operator (docs/
    arc.MD §3.4), so it is one grouped query that unnests each user's
    role array (a value that is not an array counts as no roles), rather
    than loading every user to count in Python."""
    rows = await arc.relay.sql(
        'SELECT role, count(*) AS members FROM "_users", '
        "jsonb_array_elements_text(CASE WHEN jsonb_typeof(has_roles) = 'array' THEN has_roles ELSE '[]'::jsonb END) AS role "
        "GROUP BY role"
    )
    return {row["role"]: row["members"] for row in rows}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def create_user(
    email: str,
    password: str | None = None,
    roles: list[str] | None = None,
    superuser: bool = False,
    max_sessions: int | None = None,
    username: str | None = None,
    full_name: str | None = None,
    allowed_ips: list[str] | None = None,
    identity=None,
) -> dict:
    email = email.strip().lower()
    roles = list(roles or [])
    allowed_ips = _validate_allowed_ips(allowed_ips)
    if await arc.relay.get("_users", {"email": email}, ["id"]) is not None:
        arc.relay.throw("Someone already uses this email.", status=409, code="email_taken")

    if superuser:
        if await arc.relay.get("_roles", {"name": SUPERUSER_ROLE_NAME}, ["id"]) is None:
            await arc.relay.save(
                "_roles",
                {"name": SUPERUSER_ROLE_NAME, "description": "Bypasses all role checks."},
            )
        if SUPERUSER_ROLE_NAME not in roles:
            roles.append(SUPERUSER_ROLE_NAME)

    # Unknown role names are warned-and-skipped, not a hard failure — same
    # as authn's own CLI. authn's has_roles validation hook would reject
    # them anyway; filtering first gives a clearer response shape than a
    # generic "no role named X" thrown mid-save.
    # Correctness-critical: a real role missing from this set gets wrongly
    # "skipped" below as if it didn't exist. Which is why this asks only
    # about the roles actually being requested (bounded by the caller's own
    # input) rather than loading every role in the system and filtering in
    # Python — narrower AND strictly safer, since there's no row count at
    # which this starts silently missing one. limit=None stays: the cap
    # that matters is the `in` list itself.
    known = (
        {
            r["name"]
            for r in await arc.relay.list(
                "_roles", fields=["name"], filters={"name": {"in": roles}}, limit=None
            )
        }
        if roles
        else set()
    )
    skipped = [r for r in roles if r not in known]
    roles = [r for r in roles if r in known]

    raw_password = password or secrets.token_urlsafe(16)
    try:
        # to_thread: zxcvbn scoring and (below) Argon2 hashing are real CPU
        # — running them on the event loop stalls every in-flight request.
        await asyncio.to_thread(
            check_password_strength,
            raw_password,
            min_score=arc.authn.min_password_score(),
            user_inputs=[email],
        )
    except PasswordTooLongError as exc:
        arc.relay.throw(str(exc), status=400, code="password_too_long")
    except ValueError as exc:
        arc.relay.throw(str(exc), status=400, code="weak_password")

    password_hash = await arc.authn.hash_password(raw_password)
    try:
        row = {
            "email": email,
            "password_hash": password_hash,
            "status": "Active",
            "has_roles": roles,
            "username": username or None,
            "full_name": full_name or None,
            "allowed_ips": allowed_ips,
        }
        # Left out when not given, so the column's own default (3) applies; an explicit None would store "unlimited".
        if max_sessions is not None:
            row["max_sessions"] = max_sessions
        user = await arc.relay.save("_users", row)
    except ValidationError as exc:
        arc.relay.throw(exc.public_message, status=exc.http_status, code=exc.http_code)

    return {
        "id": user["id"],
        "generated_password": None if password else raw_password,
        "skipped_unknown_roles": skipped,
    }


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def update_profile(
    email: str,
    full_name: str | None = None,
    username: str | None = None,
    allowed_ips: list[str] | None = None,
    clear_username: bool = False,
    max_sessions: int | None = None,
    clear_max_sessions: bool = False,
    identity=None,
) -> dict:
    """full_name/username/allowed_ips/max_sessions only — a separate, narrow endpoint
    from set_status/add_role/remove_role/set_password on purpose, same
    reasoning as those already being split apart: each has its own shape
    of change and its own reason to exist independently.

    `clear_username=True` is how a caller actually sets username back to
    NULL — plain absence of the `username` kwarg here means "leave it
    unchanged" (the same convention save_row's partial-update semantics
    already use elsewhere), so there has to be an explicit way to say
    "clear it" rather than "didn't mention it"."""
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")

    if username and not clear_username:
        # The same normalising authn's own username hook applies (strip, lowercase), so a clash is found here
        # and answered with a reason instead of surfacing as a unique-index error.
        owner = await arc.relay.get("_users", {"username": username.strip().lower()}, ["id"])
        if owner is not None and owner["id"] != user["id"]:
            arc.relay.throw("Someone already uses this username.", status=409, code="username_taken")

    update: dict = {"id": user["id"]}
    if full_name is not None:
        update["full_name"] = full_name.strip() or None
    if clear_username:
        update["username"] = None
    elif username is not None:
        update["username"] = username
    if allowed_ips is not None:
        update["allowed_ips"] = _validate_allowed_ips(allowed_ips)
    # Same convention as `username`: `clear_max_sessions` is how a caller removes the
    # per-user limit (NULL means unlimited); absence means unchanged.
    if clear_max_sessions:
        update["max_sessions"] = None
    elif max_sessions is not None:
        if max_sessions < 1:
            arc.relay.throw("max_sessions must be at least 1.", code="bad_max_sessions")
        update["max_sessions"] = max_sessions

    try:
        await arc.relay.save("_users", update)
    except ValidationError as exc:
        arc.relay.throw(exc.public_message, status=exc.http_status, code=exc.http_code)
    return {"ok": True}


async def _apply_status(user: dict, status: str, locked_until: str | None, identity) -> int:
    """Set one user's status the way every caller must: the guards (not yourself, not the last Superuser), a lifted
    brute-force lock when activating, and the sessions of an account that may no longer sign in ended. Returns how
    many sessions it ended. `user` carries id, email, has_roles and status."""
    if status != "Active":
        if _is_self(identity, user):
            arc.relay.throw("You can't deactivate or lock your own account.", status=400, code="cannot_lock_self")
        if SUPERUSER_ROLE_NAME in (user.get("has_roles") or []) and user.get("status") == "Active":
            await _guard_last_superuser(user["id"], why="Can't deactivate or lock this user")

    update: dict = {"id": user["id"], "status": status}
    if status == "Active":
        # A status change alone wouldn't otherwise lift a still-active
        # brute-force lock — same reasoning as authn's own CLI.
        update["failed_login_count"] = 0
        update["locked_until"] = None
    elif status == "Locked":
        # NOT self-expiring: authn's login() blocks on status != "Active"
        # regardless of this date (verified directly against auth_api.py)
        # — only the automatic brute-force path (status stays "Active",
        # only locked_until set) actually self-clears on next login. This
        # is stored purely so admins can see when a manual lock was meant
        # to end; lifting it still requires setting status back to Active.
        if locked_until:
            try:
                parsed = datetime.fromisoformat(locked_until)
            except ValueError:
                arc.relay.throw("locked_until must be an ISO datetime.", code="bad_locked_until")
            update["locked_until"] = (
                parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
            )
    await arc.relay.save("_users", update)
    if status == "Active":
        # And the sign-in page's per-name attempt counters, or the person could still be turned
        # away by name for the rest of that lock after being unlocked here.
        await arc.authn.clear_login_failures(await arc.relay.get("_users", user["id"], ["email", "username"]) or {})
    # An account that may not sign in has no business keeping the sessions it already has.
    return await arc.authn.revoke_user_sessions(user["id"]) if status != "Active" else 0


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_status(
    email: str, status: str, locked_until: str | None = None, identity=None
) -> dict:
    if status not in ("Active", "Inactive", "Locked"):
        arc.relay.throw("Status must be Active, Inactive, or Locked.", code="bad_status")
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id", "email", "has_roles", "status"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    return {"ok": True, "sessions_revoked": await _apply_status(user, status, locked_until, identity)}


#: Rows one bulk chunk may take: each user goes through the same guarded path as a single change, so a chunk is
#: bounded to keep one request short. The page asks for chunks until the cursor runs out.
_BULK_CHUNK_MAX = 200
_BULK_ACTIONS = ("Active", "Inactive", "sign_out")


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def bulk_users_by_filter(
    action: str,
    role: str | None = None,
    q: str | None = None,
    status: str | None = None,
    no_role: bool = False,
    not_role: str | None = None,
    after: str | None = None,
    limit: int = 100,
    identity=None,
) -> dict:
    """One chunk of a bulk action over EVERY user the list's own filter matches (the same filter arguments as
    list_users), not only the rows a page has loaded. Returns {changed, skipped, next_cursor}; the page calls it
    again with `next_cursor` until that is null, and shows the progress.

    The filter is evaluated here, on every chunk, so a user added after the page showed its count is included
    and one who stopped matching is not. The cursor (email order) only moves forward, so users the action itself
    changes are never visited twice.

    Actions: "Active" and "Inactive" set the status, "sign_out" ends every live session. Each user goes through the
    same rules as a single change: you are never deactivated or signed out by your own bulk action, and a Superuser
    is left alone by "Inactive" and "sign_out" (use the single-user screen for those). `skipped` says how many users
    were passed over and why."""
    if action not in _BULK_ACTIONS:
        arc.relay.throw(f"Action must be one of {', '.join(_BULK_ACTIONS)}.", code="bad_action")
    limit = max(1, min(int(limit), _BULK_CHUNK_MAX))
    filters, extra_where, extra_params = _user_filter(role, q, status, no_role, not_role)
    rows, next_cursor, _ = await cursor_page(
        "_users",
        arc.pgdb.schema("_users"),
        fields=["id", "email", "has_roles", "status"],
        filters=filters,
        order_by=("email", False),
        after=after,
        limit=limit,
        extra_where=extra_where,
        extra_params=extra_params,
        with_total=False,
    )
    changed = 0
    sessions_ended = 0
    skipped = {"yourself": 0, "superuser": 0, "already": 0, "no_sessions": 0, "failed": 0}
    first_error: str | None = None
    for user in rows:
        gentle = action != "Active"
        if gentle and _is_self(identity, user):
            skipped["yourself"] += 1
            continue
        if gentle and SUPERUSER_ROLE_NAME in (user.get("has_roles") or []):
            skipped["superuser"] += 1
            continue
        if action != "sign_out" and user.get("status") == action:
            skipped["already"] += 1
            continue
        try:
            if action == "sign_out":
                ended = await arc.authn.revoke_user_sessions(user["id"])
            else:
                ended = await _apply_status(user, action, None, identity)
        except Exception as exc:  # one user's refusal must not stop the rest of the chunk
            skipped["failed"] += 1
            first_error = first_error or str(getattr(exc, "detail", None) or exc)
            continue
        if action == "sign_out" and not ended:
            skipped["no_sessions"] += 1
            continue
        sessions_ended += ended
        changed += 1
    return {
        "changed": changed,
        "sessions_ended": sessions_ended,
        "skipped": skipped,
        "first_error": first_error,
        "next_cursor": next_cursor,
    }


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def add_role(email: str, role: str, identity=None) -> dict:
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id", "has_roles"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    current = list(user.get("has_roles") or [])
    if role not in current:  # idempotent, same as the CLI
        current.append(role)
        await arc.relay.save("_users", {"id": user["id"], "has_roles": current})
    return {"ok": True, "has_roles": current}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def remove_role(email: str, role: str, identity=None) -> dict:
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id", "email", "has_roles", "status"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    before = list(user.get("has_roles") or [])
    if role == SUPERUSER_ROLE_NAME and role in before:
        if _is_self(identity, user):
            arc.relay.throw("You can't remove your own Superuser role.", status=400, code="cannot_demote_self")
        if user.get("status") == "Active":
            await _guard_last_superuser(user["id"], why="Can't remove Superuser")
    current = [r for r in before if r != role]
    if current != before:  # idempotent, same as the CLI
        await arc.relay.save("_users", {"id": user["id"], "has_roles": current})
    return {"ok": True, "has_roles": current}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_password(email: str, password: str, identity=None) -> dict:
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id", "email", "username"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    try:
        await asyncio.to_thread(
            check_password_strength,
            password,
            min_score=arc.authn.min_password_score(),
            user_inputs=[email],
        )
    except PasswordTooLongError as exc:
        arc.relay.throw(str(exc), status=400, code="password_too_long")
    except ValueError as exc:
        arc.relay.throw(str(exc), status=400, code="weak_password")

    password_hash = await arc.authn.hash_password(password)
    await arc.relay.save(
        "_users",
        {
            "id": user["id"],
            "password_hash": password_hash,
            "failed_login_count": 0,
            "locked_until": None,
        },
    )
    await arc.authn.clear_login_failures(user)

    # An admin-assisted reset is exactly the moment an old, possibly-
    # compromised session shouldn't keep working — same reasoning authn's
    # own CLI set-password already documents.
    revoked = await arc.authn.revoke_user_sessions(user["id"])
    return {"ok": True, "sessions_revoked": revoked}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_user_mfa_required(email: str, enable_mfa: bool, identity=None) -> dict:
    """Separate from update_profile on purpose, same reasoning set_status/
    add_role/set_password already are each their own endpoint: this is
    its own concern (authn's mfa_required_for reads it as
    `role.enable_mfa OR this flag` — there is deliberately no per-user
    exemption from a role's own mandate, only an ADDITIONAL requirement
    a role doesn't already impose), not a profile field. No self-lockout
    guard needed, unlike deactivating: turning this off never signs
    anyone out or weakens an existing session, it only changes what the
    NEXT login requires."""
    user = await arc.relay.get("_users", {"email": email.strip().lower()}, ["id"])
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    await arc.relay.save("_users", {"id": user["id"], "enable_mfa": enable_mfa})
    return {"ok": True, "enable_mfa": enable_mfa}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def rotate_signing_key(email: str, terminate_sessions: bool = False, identity=None) -> dict:
    """Clears signing_public_key. authn's own write-once rule
    (auth_api.verify_mfa: a key is only ever accepted while the column
    is still null, and resubmitting one once it isn't is treated as a
    security incident, not a validation error) means this is the ONLY
    way back in for them: a fresh key, proven by signing a real
    challenge, on their next login - there's no "replace it with this
    other key" shortcut, by design.

    `terminate_sessions` is a separate, explicit choice from the
    rotation itself: a Superuser clicking Rotate is saying "I want a new
    key," not necessarily "this account is compromised right now" - two
    different judgment calls, same reasoning the design discussion
    settled on for keeping them apart rather than ending every session
    automatically."""
    user = await arc.relay.get(
        "_users", {"email": email.strip().lower()}, ["id", "signing_public_key"]
    )
    if user is None:
        arc.relay.throw("User not found.", status=404, code="not_found")
    if user["signing_public_key"] is None:
        arc.relay.throw("This user has no signing key to rotate.", status=400, code="no_signing_key")

    await arc.relay.save("_users", {"id": user["id"], "signing_public_key": None})
    revoked = await arc.authn.revoke_user_sessions(user["id"]) if terminate_sessions else 0
    return {"ok": True, "sessions_revoked": revoked}
