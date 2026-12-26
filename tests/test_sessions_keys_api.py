"""What the Sessions and Access keys pages ask of the API, on a scratch PostgreSQL (ARC_TEST_PG_DSN; skipped otherwise).

The real `cursor_page` runs against the real authn schema files; only the database calls are faked onto the
scratch connection."""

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


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_session_and_key_lists_counts_and_owners(monkeypatch):
    import asyncpg
    from pgdb.model import load_schemas_dir

    schemas = {s.table: s for s in load_schemas_dir(AUTHN_SCHEMAS, plugin="authn")}

    async def run():
        conn = await asyncpg.connect(DSN)
        await conn.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        async def sql_one(query, *args):
            row = await conn.fetchrow(query, *args)
            return dict(row) if row else None

        async def sql_val(query, *args):
            return await conn.fetchval(query, *args)

        async def get(table, where, fields=None):
            clause = " AND ".join(f'"{k}" = ${i}' for i, k in enumerate(where, 1))
            row = await conn.fetchrow(f'SELECT * FROM "{table}" WHERE {clause}', *where.values())
            return dict(row) if row else None

        async def save(table, data, by=None, output=None):
            columns = [c for c in data if c != "id"]
            sets = ", ".join(f'"{c}" = ${i}' for i, c in enumerate(columns, 2))
            row = await conn.fetchrow(f'UPDATE "{table}" SET {sets} WHERE id = $1::uuid RETURNING *', str(data["id"]), *[data[c] for c in columns])
            return {name: row[name] for name in ["id", *(output or [])]}  # what relay.save() answers with

        invalidated = []

        async def invalidate_session_cache(token_hash):
            invalidated.append(token_hash)

        relay = SimpleNamespace(
            throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f),
            sql=sql, sql_one=sql_one, sql_val=sql_val, get=get, save=save,
            all_columns=lambda table: [f.name for f in schemas[table].all_fields()],
        )
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda table: schemas[table], ref_columns=lambda: {}), raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        monkeypatch.setattr(arc, "authn", SimpleNamespace(invalidate_session_cache=invalidate_session_cache), raising=False)
        sessions, keys = _load("sessions_api"), _load("access_keys_api")

        try:
            await conn.execute('DROP TABLE IF EXISTS "_users", "_sessions", "_access_keys" CASCADE')
            await conn.execute('CREATE TABLE "_users" (id uuid primary key default gen_random_uuid(), username text, email text, full_name text)')
            await conn.execute(
                'CREATE TABLE "_sessions" (id uuid primary key default gen_random_uuid(), "user" uuid, token_hash text, session_type text, '
                "expires_at timestamptz, ip_address text, user_agent text, revoked_at timestamptz, last_seen_at timestamptz)"
            )
            await conn.execute(
                'CREATE TABLE "_access_keys" (id uuid primary key default gen_random_uuid(), "user" uuid, key_prefix text, key_hash text, label text, '
                "scopes jsonb, allowed_ips jsonb, expires_at timestamptz, last_used_at timestamptz, revoked_at timestamptz, created_by text)"
            )
            ann = str(await conn.fetchval("INSERT INTO \"_users\" (username, email, full_name) VALUES ('ann', 'ann@x.io', 'Ann Lee') RETURNING id"))
            bob = str(await conn.fetchval("INSERT INTO \"_users\" (username, email) VALUES ('bobby', 'bob@x.io') RETURNING id"))
            now = datetime.now(timezone.utc)

            async def session(owner, kind="Fixed", ends=timedelta(days=1), seen=timedelta(hours=3), revoked=False, ip="10.0.0.1"):
                await conn.execute(
                    'INSERT INTO "_sessions" ("user", session_type, expires_at, ip_address, last_seen_at, revoked_at) VALUES ($1::uuid, $2, $3, $4, $5, $6)',
                    owner, kind, now + ends, ip, now - seen, now if revoked else None,
                )

            await session(ann, seen=timedelta(minutes=1), ip="10.0.0.1")  # online
            await session(ann, kind="Extended", ip="10.0.0.2")  # active
            await session(bob, ends=timedelta(days=-1), ip="192.168.1.5")  # expired
            await session(bob, revoked=True, ip="10.0.0.3")  # revoked

            async def ips(**kw):
                return sorted(r["ip_address"] for r in (await sessions.list_sessions(**kw))["rows"])

            assert await sessions.count_sessions_by_state() == {"counts": {"active": 2, "online": 1, "expired": 1, "revoked": 1}}
            assert len(await ips()) == 4
            assert await ips(state="active") == ["10.0.0.1", "10.0.0.2"]
            assert await ips(state="online") == ["10.0.0.1"]
            assert await ips(state="expired,revoked") == ["10.0.0.3", "192.168.1.5"]  # several at once
            assert await ips(session_type="Extended") == ["10.0.0.2"]
            assert await ips(state="active", session_type="Fixed") == ["10.0.0.1"]
            assert await ips(q="ann lee") == [] and await ips(q="ann@") == ["10.0.0.1", "10.0.0.2"]  # q matches the owner's email, not name
            assert await ips(q="BOBBY") == await ips(username="bobby") == ["10.0.0.3", "192.168.1.5"]  # and their username
            assert await ips(q="192.168") == ["192.168.1.5"]
            with pytest.raises(Thrown) as bad:
                await sessions.list_sessions(session_type="Forever")
            assert bad.value.code == "bad_session_type"
            owned = {r["ip_address"]: (r["user_username"], r["user_email"], r["user_name"]) for r in (await sessions.list_sessions())["rows"]}
            assert owned["10.0.0.1"] == ("ann", "ann@x.io", "Ann Lee") and owned["192.168.1.5"] == ("bobby", "bob@x.io", None)

            # --- end by filter: every live session the filter matches, in chunks, never the caller's own
            await session(bob, ip="10.0.9.1")
            await session(bob, ip="10.0.9.2")

            async def end_all(**kw):
                out = {"changed": 0, "yourself": 0, "chunks": 0}
                after = None
                while True:
                    r = await sessions.end_sessions_by_filter(after=after, **kw)
                    out["changed"] += r["changed"]
                    out["yourself"] += r["skipped"]["yourself"]
                    out["chunks"] += 1
                    after = r["next_cursor"]
                    if not after:
                        return out

            async def live_ips():
                return sorted(r["ip_address"] for r in await conn.fetch('SELECT ip_address FROM "_sessions" WHERE revoked_at IS NULL AND expires_at > now()'))

            assert await live_ips() == ["10.0.0.1", "10.0.0.2", "10.0.9.1", "10.0.9.2"]
            # a state that matches no live session ends nothing: expired ones are never "ended"
            assert (await end_all(state="expired", identity=SimpleNamespace(user_id=ann)))["changed"] == 0
            assert len(await live_ips()) == 4
            # four live sessions in chunks of one; ann's two are skipped because ann is the caller
            done = await end_all(state="active", limit=1, identity=SimpleNamespace(user_id=ann))
            assert done == {"changed": 2, "yourself": 2, "chunks": 4}
            assert await live_ips() == ["10.0.0.1", "10.0.0.2"] and len(invalidated) == 2
            # the filter is the list's: only Extended ones, and an owner's email narrows it
            done = await end_all(state="active", session_type="Extended", identity=SimpleNamespace(user_id=bob))
            assert done["changed"] == 1 and await live_ips() == ["10.0.0.1"]
            assert (await end_all(email="ann@x.io", identity=SimpleNamespace(user_id="root")))["changed"] == 1 and await live_ips() == []

            # --- keys
            async def key(owner, label, scopes, ends=None, revoked=False):
                await conn.execute(
                    'INSERT INTO "_access_keys" ("user", key_prefix, key_hash, label, scopes, expires_at, revoked_at, created_by) VALUES ($1::uuid, $2, $2, $3, $4::jsonb, $5, $6, \'root@x.io\')',
                    owner, label[:6], label, scopes, None if ends is None else now + ends, now if revoked else None,
                )

            await key(ann, "never", ["Viewer"])
            await key(ann, "soon", ["Viewer"], ends=timedelta(days=2))
            await key(bob, "later", ["Editor"], ends=timedelta(days=60))
            await key(bob, "lapsed", ["Editor"], ends=timedelta(days=-3))
            await key(bob, "gone", ["Editor"], revoked=True)

            async def labels(**kw):
                return sorted(r["label"] for r in (await keys.list_access_keys(**kw))["rows"])

            assert await keys.count_keys_by_state() == {"counts": {"active": 3, "expiring": 1, "expired": 1, "revoked": 1}}

            async def own_list(label):
                return next(r["allowed_ips"] for r in (await keys.list_access_keys())["rows"] if r["label"] == label)

            assert await own_list("never") is None
            changed = await keys.update_access_key_ips(key_prefix="never", allowed_ips=["203.0.113.7"])
            assert changed == {"ok": True, "allowed_ips": ["203.0.113.7"]} and await own_list("never") == ["203.0.113.7"]
            with pytest.raises(Thrown) as missing:
                await keys.update_access_key_ips(key_prefix="nothing", allowed_ips=[])
            assert missing.value.code == "not_found"
            assert await labels(state="active") == ["later", "never", "soon"]
            assert await labels(state="expiring") == ["soon"]
            assert await labels(state="expired,revoked") == ["gone", "lapsed"]
            assert await labels() == ["gone", "lapsed", "later", "never", "soon"]
            assert await labels(state="active", scope="Viewer", q="ann") == ["never", "soon"]
            first = (await keys.list_access_keys(limit=2))
            assert len(first["rows"]) == 2 and first["next_cursor"] and first["total"] == 5
            row = next(r for r in (await keys.list_access_keys(q="never"))["rows"])
            assert (row["user_username"], row["user_email"], row["user_name"], row["created_by"]) == ("ann", "ann@x.io", "Ann Lee", "root@x.io")
        finally:
            await conn.execute('DROP TABLE IF EXISTS "_users", "_sessions", "_access_keys" CASCADE')
            await conn.close()

    asyncio.run(run())
