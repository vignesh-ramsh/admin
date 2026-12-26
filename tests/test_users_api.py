"""What the Users and Roles pages ask of the API, run against a scratch PostgreSQL (ARC_TEST_PG_DSN; skipped otherwise).

The real `cursor_page` runs against the real authn schema files, so a sort column or field that the table does not
have fails here and not in front of the user. Only the database calls are faked (onto the scratch connection)."""

import asyncio
import importlib
import importlib.util
import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

DSN = os.environ.get("ARC_TEST_PG_DSN")
API = Path(__file__).resolve().parent.parent / "api"
AUTHN_SCHEMAS = Path(__file__).resolve().parents[2] / "authn" / "schemas"


class Thrown(Exception):
    def __init__(self, message, status=None, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


def _load(name):
    spec = importlib.util.spec_from_file_location(f"_t_{name}", API / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _identity(user_id):
    return SimpleNamespace(user_id=user_id)


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_users_roles_and_keys_reads_and_guards(monkeypatch):
    import asyncpg
    from pgdb.model import load_schemas_dir

    schemas = {s.table: s for s in load_schemas_dir(AUTHN_SCHEMAS, plugin="authn")}

    async def run():
        conn = await asyncpg.connect(DSN)
        await conn.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        async def sql_val(query, *args):
            return await conn.fetchval(query, *args)

        async def get(table, where, fields=None):
            where = where if isinstance(where, dict) else {"id": where}
            clause = " AND ".join(f'"{k}" = ${i}' for i, k in enumerate(where, 1))
            row = await conn.fetchrow(f'SELECT * FROM "{table}" WHERE {clause}', *where.values())
            return dict(row) if row else None

        async def save(table, data, by=None):
            columns = [c for c in data if c != "id"]
            sets = ", ".join(f'"{c}" = ${i}' for i, c in enumerate(columns, 2))
            await conn.execute(f'UPDATE "{table}" SET {sets} WHERE id = $1::uuid', str(data["id"]), *[data[c] for c in columns])
            return data

        revoked = []

        async def revoke_user_sessions(user_id, by=None):
            revoked.append(str(user_id))
            return 1

        async def clear_login_failures(*args, **kw):
            pass

        relay = SimpleNamespace(
            throw=_throw,
            QueryError=Exception,
            whitelist=lambda **kw: (lambda f: f),
            sql=sql,
            sql_val=sql_val,
            get=get,
            save=save,
            all_columns=lambda table: [f.name for f in schemas[table].all_fields()],
        )
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda table: schemas[table], ref_columns=lambda: {}), raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        monkeypatch.setattr(arc, "authn", SimpleNamespace(revoke_user_sessions=revoke_user_sessions, clear_login_failures=clear_login_failures), raising=False)
        users, keys = _load("users_api"), _load("access_keys_api")
        monkeypatch.setattr(users, "arc", arc)

        async def list_users_via_relay(table, *, fields, filters, limit):
            row = await conn.fetchrow('SELECT * FROM "_users" WHERE id = $1::uuid', filters["id"])
            return [dict(row)] if row else []

        relay.list = list_users_via_relay

        try:
            await conn.execute('DROP TABLE IF EXISTS "_users", "_sessions", "_access_keys" CASCADE')
            await conn.execute(
                'CREATE TABLE "_users" (id uuid primary key default gen_random_uuid(), email text unique, password_hash text, '
                "status text, has_roles jsonb, max_sessions int, allowed_ips jsonb, failed_login_count int, locked_until timestamptz, "
                "last_login_at timestamptz, username text, full_name text, created_by text, updated_by text, theme text, "
                "enable_mfa boolean, signing_public_key text)"
            )
            await conn.execute('CREATE TABLE "_sessions" (id uuid primary key default gen_random_uuid(), "user" uuid, revoked_at timestamptz, expires_at timestamptz)')
            await conn.execute(
                'CREATE TABLE "_access_keys" (id uuid primary key default gen_random_uuid(), "user" uuid, key_prefix text, label text, '
                "scopes jsonb, allowed_ips jsonb, expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz, created_by text)"
            )

            async def user(email, status="Active", roles=None, name=None):
                return str(
                    await conn.fetchval(
                        'INSERT INTO "_users" (email, status, has_roles, full_name, username) VALUES ($1, $2, $3::jsonb, $4, $5) RETURNING id',
                        email, status, roles, name, email.split("@")[0],
                    )
                )

            ann = await user("ann@x.io", roles=["Superuser"])
            bob = await user("bob@x.io", roles=["Viewer"], name="Bob Stone")
            cy = await user("cy@x.io", status="Locked", roles=[])
            dee = await user("dee@x.io", status="Inactive", roles=None)

            async def session(owner, live=True, revoked=False):
                now = datetime.now(timezone.utc)
                await conn.execute(
                    'INSERT INTO "_sessions" ("user", revoked_at, expires_at) VALUES ($1::uuid, $2, $3)',
                    owner, now if revoked else None, now + timedelta(days=1 if live else -1),
                )

            for _ in range(2):
                await session(ann)
            await session(ann, revoked=True)
            await session(ann, live=False)
            await session(bob)

            # --- list_users: everything the page filters on, through the real pagination and schema
            everyone = await users.list_users()
            assert [r["email"] for r in everyone["rows"]] == ["ann@x.io", "bob@x.io", "cy@x.io", "dee@x.io"]
            assert {r["email"]: r["active_sessions"] for r in everyone["rows"]} == {"ann@x.io": 2, "bob@x.io": 1, "cy@x.io": 0, "dee@x.io": 0}
            assert everyone["total"] == 4 and everyone["next_cursor"] is None

            async def emails(**kw):
                return [r["email"] for r in (await users.list_users(**kw))["rows"]]

            assert await emails(status="Locked") == ["cy@x.io"]
            assert await emails(status="Active, Inactive") == ["ann@x.io", "bob@x.io", "dee@x.io"]
            assert await emails(role="Viewer") == ["bob@x.io"]
            assert await emails(not_role="Viewer") == ["ann@x.io", "cy@x.io", "dee@x.io"]  # a user with no roles at all is still not a member
            assert await emails(no_role=True) == ["cy@x.io", "dee@x.io"]  # [] and NULL both mean "no role"
            assert await emails(q="STONE") == ["bob@x.io"]  # full name, any case
            assert await emails(q="dee") == ["dee@x.io"]
            assert await emails(q="100%") == []  # % is literal
            assert await emails(status="Active", role="Viewer", q="bob") == ["bob@x.io"]
            first = await users.list_users(limit=2)
            assert [r["email"] for r in first["rows"]] == ["ann@x.io", "bob@x.io"] and first["next_cursor"]
            assert await emails(after=first["next_cursor"], limit=2) == ["cy@x.io", "dee@x.io"]
            with pytest.raises(Thrown) as bad:
                await users.list_users(status="Banished")
            assert bad.value.code == "bad_status"

            one = await users.get_user(bob)
            assert one["email"] == "bob@x.io" and one["active_sessions"] == 1 and one["id"] == bob
            with pytest.raises(Thrown) as missing:
                await users.get_user("00000000-0000-0000-0000-000000000000")
            assert missing.value.status == 404

            assert await users.count_users_by_status() == {"counts": {"Active": 2, "Inactive": 1, "Locked": 1, "Flagged": 0}}

            # --- guards: nobody locks themselves out, and a Superuser always remains
            with pytest.raises(Thrown) as own:
                await users.set_status(username="ann", status="Inactive", identity=_identity(ann))
            assert own.value.code == "cannot_lock_self"
            with pytest.raises(Thrown) as last:
                await users.set_status(username="ann", status="Inactive", identity=_identity(bob))
            assert last.value.code == "last_superuser"
            with pytest.raises(Thrown) as last_role:
                await users.remove_role(username="ann", role="Superuser", identity=_identity(bob))
            assert last_role.value.code == "last_superuser"
            with pytest.raises(Thrown) as demote:
                await users.remove_role(username="ann", role="Superuser", identity=_identity(ann))
            assert demote.value.code == "cannot_demote_self"
            assert revoked == []

            # an ordinary user can be deactivated; their sessions end with it; activating again ends nothing
            assert (await users.set_status(username="bob", status="Inactive", identity=_identity(ann)))["sessions_revoked"] == 1
            assert revoked == [bob]
            assert await conn.fetchval('SELECT status FROM "_users" WHERE id = $1::uuid', bob) == "Inactive"
            assert (await users.set_status(username="bob", status="Active", identity=_identity(ann)))["sessions_revoked"] == 0

            # a second active Superuser makes the first one removable
            eve = await user("eve@x.io", roles=["Superuser"])
            await users.remove_role(username="ann", role="Superuser", identity=_identity(eve))
            assert await conn.fetchval('SELECT has_roles FROM "_users" WHERE id = $1::uuid', ann) == []

            # a user is named by username or by email, one of the two; the username itself is not something to change
            await users.update_profile(username="BOB", full_name="Bob S", max_sessions=3, identity=_identity(eve))
            await users.update_profile(email="bob@x.io", full_name="Bob T", identity=_identity(eve))
            assert tuple(await conn.fetchrow('SELECT username, full_name, max_sessions FROM "_users" WHERE id = $1::uuid', bob)) == ("bob", "Bob T", 3)
            for who, code in (({}, "user_required"), ({"username": "bob", "email": "bob@x.io"}, "user_required"), ({"username": "bob@x.io"}, "not_found")):
                with pytest.raises(Thrown) as refused:
                    await users.update_profile(**who, full_name="x")
                assert refused.value.code == code

            # create_user refuses a name or an email that is taken before touching anything else
            for who, code in ((("new", "BOB@x.io"), "email_taken"), (("BOB", "new@x.io"), "username_taken")):
                with pytest.raises(Thrown) as taken:
                    await users.create_user(*who)
                assert taken.value.status == 409 and taken.value.code == code

            # --- bulk by filter: every user the list's filter matches, in chunks, with the single-change guards
            z1 = await user("zed1@x.io", roles=[])
            z2 = await user("zed2@x.io", roles=[])
            z3 = await user("zed3@x.io", roles=[])
            z4 = await user("zed4@x.io", status="Inactive", roles=[])
            z5 = await user("zed5@x.io", roles=["Superuser"])

            async def bulk(**kw):
                total = {"changed": 0, "skipped": {}, "chunks": 0}
                after = None
                while True:
                    r = await users.bulk_users_by_filter(after=after, **kw)
                    total["changed"] += r["changed"]
                    total["chunks"] += 1
                    for k, v in r["skipped"].items():
                        total["skipped"][k] = total["skipped"].get(k, 0) + v
                    after = r["next_cursor"]
                    if not after:
                        return total

            async def status_of(*ids):
                return [await conn.fetchval('SELECT status FROM "_users" WHERE id = $1::uuid', i) for i in ids]

            revoked.clear()
            # three chunks of two over five matches: Inactive reaches zed1-3, passes zed4 (already) and zed5 (Superuser)
            done = await bulk(action="Inactive", q="zed", limit=2, identity=_identity(eve))
            assert done["changed"] == 3 and done["chunks"] == 3
            assert done["skipped"]["already"] == 1 and done["skipped"]["superuser"] == 1
            assert await status_of(z1, z2, z3, z4, z5) == ["Inactive", "Inactive", "Inactive", "Inactive", "Active"]
            assert sorted(revoked) == sorted([z1, z2, z3])  # deactivating ends the sessions

            # Active again over the same filter: the four inactive ones, the Superuser is already active
            done = await bulk(action="Active", q="zed", limit=2, identity=_identity(eve))
            assert done["changed"] == 4 and done["skipped"]["already"] == 1
            assert await status_of(z1, z2, z3, z4, z5) == ["Active"] * 5

            # the filter is the list's: only Locked users, and the caller is never touched by their own action
            assert (await bulk(action="Inactive", status="Locked", identity=_identity(eve)))["changed"] == 1  # cy
            assert await status_of(cy) == ["Inactive"]
            own = await bulk(action="Inactive", q="zed1", identity=_identity(z1))
            assert own["changed"] == 0 and own["skipped"]["yourself"] == 1
            assert await status_of(z1) == ["Active"]

            # sign out: everyone matched except yourself and Superusers
            revoked.clear()
            out = await bulk(action="sign_out", q="zed", identity=_identity(z2))
            assert sorted(revoked) == sorted([z1, z3, z4])
            assert out["skipped"]["yourself"] == 1 and out["skipped"]["superuser"] == 1

            # a chunk never exceeds its cap, and an unknown action or status is refused before anything is read
            assert (await users.bulk_users_by_filter(action="Active", q="zed", limit=10_000, identity=_identity(eve)))["next_cursor"] is None
            with pytest.raises(Thrown) as bad_action:
                await users.bulk_users_by_filter(action="Delete", q="zed")
            assert bad_action.value.code == "bad_action"
            with pytest.raises(Thrown) as bad_status:
                await users.bulk_users_by_filter(action="Active", status="Banished")
            assert bad_status.value.code == "bad_status"

            # --- access keys by scope, through the real pagination and schema
            async def key(owner, scopes, label, revoked_at=None):
                await conn.execute(
                    'INSERT INTO "_access_keys" ("user", key_prefix, label, scopes, revoked_at) VALUES ($1::uuid, $2, $3, $4::jsonb, $5)',
                    owner, label[:4], label, scopes, revoked_at,
                )

            await key(bob, ["Viewer"], "reports")
            await key(bob, ["Viewer", "Editor"], "sync")
            await key(eve, ["Editor"], "ci")
            found = await keys.list_access_keys(scope="Editor")
            assert sorted(r["label"] for r in found["rows"]) == ["ci", "sync"]
            both = await keys.list_access_keys(scope="Viewer", q="rep", state="active")
            assert [r["label"] for r in both["rows"]] == ["reports"]  # scope combines with the other filters
            assert (await keys.list_access_keys(scope="Nobody"))["rows"] == []
            assert (await keys.count_keys_by_scope()) == {"Viewer": 2, "Editor": 2}
        finally:
            await conn.execute('DROP TABLE IF EXISTS "_users", "_sessions", "_access_keys" CASCADE')
            await conn.close()

    asyncio.run(run())


def test_the_superuser_role_cannot_be_deleted(monkeypatch):
    monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f)), raising=False)
    roles = _load("roles_api")
    with pytest.raises(Thrown) as refused:
        asyncio.run(roles.delete_role("Superuser"))
    assert refused.value.code == "built_in_role"


def test_a_role_name_that_is_reserved_or_taken_is_refused(monkeypatch):
    async def get(table, where, fields=None):
        return {"id": "r1"} if where == {"name": "Editor"} else None

    monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f), get=get), raising=False)
    roles = _load("roles_api")
    for name, code, status in (("  ", "invalid_role", 400), ("*", "invalid_role", 400), (" Editor ", "role_exists", 409)):
        with pytest.raises(Thrown) as refused:
            asyncio.run(roles.create_role(name))
        assert (refused.value.code, refused.value.status) == (code, status)
