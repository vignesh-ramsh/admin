"""The small API additions: undo ids for deletes, trash labels, session/key states, key counts per scope,
job-log text search. SQL-backed ones need ARC_TEST_PG_DSN (a scratch database; the test creates and drops its own tables)."""

import asyncio
import importlib.util
import os
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc


class Thrown(Exception):
    pass


def _throw(message, **kw):
    raise Thrown(message)


class _QueryError(Exception):
    pass


def _fake_relay(**extra):
    """arc.relay needs a booted kernel; these tests only need a few of its names."""
    return SimpleNamespace(throw=_throw, QueryError=_QueryError, whitelist=lambda **kw: (lambda f: f), **extra)


# admin._dataops reads arc.relay.QueryError at import time
arc.relay = _fake_relay()
arc.tz = importlib.import_module("arc.tz")  # the real helpers; only the namespace attach needs a boot

from admin import _dataops  # noqa: E402
from admin._pagination import all_of  # noqa: E402

API = Path(__file__).resolve().parent.parent / "api"


def _load(name):
    spec = importlib.util.spec_from_file_location(f"_t_{name}", API / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_all_of_renumbers_each_part_after_the_ones_before_it():
    where, params = all_of(("a = $1", [1]), ("", []), ("b = $1 AND c = $2", [2, 3]))
    assert where == "(a = $1) AND (b = $2 AND c = $3)"
    assert params == [1, 2, 3]
    assert all_of(("", [])) == ("", [])


def test_unknown_states_are_refused(monkeypatch):
    monkeypatch.setattr(arc, "relay", _fake_relay(), raising=False)
    for name in ("sessions_api", "access_keys_api"):
        module = _load(name)
        assert module._state_clause(None) == ("", [])
        with pytest.raises(Thrown):
            module._state_clause("weird")


DSN = os.environ.get("ARC_TEST_PG_DSN")


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_sql_behind_the_new_endpoints(monkeypatch):
    import asyncpg

    async def run():
        conn = await asyncpg.connect(DSN)

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        monkeypatch.setattr(arc, "relay", _fake_relay(sql=sql), raising=False)
        now = arc.tz.utcnow()
        try:
            await conn.execute('DROP TABLE IF EXISTS _trash, _access_keys, _sessions')
            await conn.execute(
                'CREATE TABLE _trash (id uuid primary key default gen_random_uuid(), "table" text, drop_type text, snapshot jsonb, restored_at timestamptz)'
            )
            await conn.execute(
                "CREATE TABLE _access_keys (id serial, scopes jsonb, expires_at timestamptz, revoked_at timestamptz, last_used_at timestamptz)"
            )
            await conn.execute(
                "CREATE TABLE _sessions (id serial, expires_at timestamptz, revoked_at timestamptz, last_seen_at timestamptz)"
            )

            # --- undo ids: newest un-restored entry per deleted row, only for that table
            await conn.execute(
                "INSERT INTO _trash (\"table\", drop_type, snapshot, restored_at) VALUES "
                "('t', 'Row', '{\"id\": \"r1\", \"name\": \"Old\"}', now()),"
                "('t', 'Row', '{\"id\": \"r1\", \"name\": \"New\"}', NULL),"
                "('t', 'Row', '{\"id\": \"r2\"}', NULL),"
                "('other', 'Row', '{\"id\": \"r1\"}', NULL),"
                "('t', 'Column', '{\"id\": \"r1\"}', NULL)"
            )
            ids = await _dataops.trash_ids_for("t", ["r1", "r2", "r3"])
            assert set(ids) == {"r1", "r2"}
            newest = await conn.fetchval("SELECT id::text FROM _trash WHERE \"table\"='t' AND drop_type='Row' AND snapshot->>'name'='New'")
            assert ids["r1"] == newest
            assert await _dataops.trash_ids_for("t", []) == {}
            assert await _dataops.trash_ids_for("t", [str(i) for i in range(_dataops.UNDO_MAX_ROWS + 1)]) == {}

            # --- trash label: first named field wins, blank is skipped
            trash = _load("trash_api")
            await conn.execute(
                "INSERT INTO _trash (\"table\", drop_type, snapshot) VALUES "
                "('lab', 'Row', '{\"name\": \"Second\", \"full_name\": \"First\"}'),"
                "('lab', 'Row', '{\"name\": \"\", \"email\": \"a@b.c\"}'),"
                "('lab', 'Row', '{\"qty\": 3}')"
            )
            labels = [r["label"] for r in await conn.fetch(f"SELECT {trash._LABEL_SQL} AS label FROM _trash WHERE \"table\"='lab' ")]
            assert sorted(labels, key=str) == ["First", None, "a@b.c"]

            # --- keys per scope: revoked and expired keys do not count
            await conn.execute(
                "INSERT INTO _access_keys (scopes, expires_at, revoked_at) VALUES "
                "('[\"Sales\",\"Support\"]', NULL, NULL),"
                "('[\"Sales\"]', $1, NULL),"
                "('[\"Sales\"]', NULL, now()),"
                "('[\"Support\"]', $2, NULL),"
                "('\"not-an-array\"', NULL, NULL)",
                now + timedelta(days=30),
                now - timedelta(days=1),
            )
            keys = _load("access_keys_api")
            counted = await keys.count_keys_by_scope()
            assert counted == {"Sales": 2, "Support": 1}

            for state, expected in {"active": 3, "expiring": 0, "expired": 1, "revoked": 1}.items():
                where, params = keys._state_clause(state)
                assert await conn.fetchval(f"SELECT count(*) FROM _access_keys WHERE {where}", *params) == expected, state
            await conn.execute("INSERT INTO _access_keys (scopes, expires_at) VALUES ('[]', $1)", now + timedelta(days=2))
            where, params = keys._state_clause("expiring")
            assert await conn.fetchval(f"SELECT count(*) FROM _access_keys WHERE {where}", *params) == 1

            # --- session states
            await conn.execute(
                "INSERT INTO _sessions (expires_at, revoked_at, last_seen_at) VALUES "
                "($1, NULL, $2),"  # online
                "($1, NULL, $3),"  # active, not online
                "($1, NULL, NULL),"  # active, never seen
                "($4, NULL, $3),"  # expired
                "($1, now(), $2)",  # revoked
                now + timedelta(days=1),
                now - timedelta(minutes=1),
                now - timedelta(hours=3),
                now - timedelta(hours=1),
            )
            sessions = _load("sessions_api")
            for state, expected in {"active": 3, "online": 1, "expired": 1, "revoked": 1}.items():
                where, params = sessions._state_clause(state)
                assert await conn.fetchval(f"SELECT count(*) FROM _sessions WHERE {where}", *params) == expected, state
        finally:
            await conn.execute('DROP TABLE IF EXISTS _trash, _access_keys, _sessions')
            await conn.close()

    asyncio.run(run())
