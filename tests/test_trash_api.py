"""The Trash page's reads and its restore, against a scratch PostgreSQL (ARC_TEST_PG_DSN); skipped otherwise.

What matters here: a restore that the database refuses (a unique value taken, a reference that is gone)
must come back as a 409 that says why, not as a 500."""

import asyncio
import importlib
import importlib.util
import json
import os
from datetime import datetime, timedelta, timezone
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

DSN = os.environ.get("ARC_TEST_PG_DSN")
API = Path(__file__).resolve().parent.parent / "api"


class Thrown(Exception):
    def __init__(self, message, status=None, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_trash_reads_and_restore(monkeypatch):
    import asyncpg
    from pgdb.model import SchemaError

    async def run():
        conn = await asyncpg.connect(DSN)

        @asynccontextmanager
        async def acquire():
            yield conn

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        async def sql_one(query, *args):
            row = await conn.fetchrow(query, *args)
            return dict(row) if row else None

        async def sql_val(query, *args):
            return await conn.fetchval(query, *args)

        def schema(table):
            if table not in ("t_dept", "t_emp"):
                raise SchemaError(f"unknown table {table}")

        relay = SimpleNamespace(throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f), sql=sql, sql_one=sql_one, sql_val=sql_val, actor=lambda: "admin@x.io")
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=schema, acquire=acquire), raising=False)
        monkeypatch.setattr(arc, "settings", SimpleNamespace(get=lambda key: 45), raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        spec = importlib.util.spec_from_file_location("_t_trash_api", API / "trash_api.py")
        trash = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(trash)

        try:
            await conn.execute("DROP TABLE IF EXISTS t_emp, t_dept, _trash CASCADE")
            await conn.execute('CREATE TABLE _trash (id uuid primary key default gen_random_uuid(), "table" text, drop_type text, snapshot jsonb, deleted_by text, deleted_at timestamptz default now(), restored_at timestamptz)')
            await conn.execute("CREATE TABLE t_dept (id uuid primary key, code text unique, name text)")
            await conn.execute("CREATE TABLE t_emp (id uuid primary key, email text unique, dept uuid references t_dept(id))")
            d1, d2, e1, e2, e3 = [await conn.fetchval("SELECT gen_random_uuid()::text") for _ in range(5)]

            async def trashed(table, snap, drop="Row", by="ann@x.io"):
                return str(await conn.fetchval('INSERT INTO _trash ("table", drop_type, snapshot, deleted_by) VALUES ($1, $2, $3::jsonb, $4) RETURNING id', table, drop, json.dumps(snap), by))

            t_dept = await trashed("t_dept", {"id": d1, "code": "OPS", "name": "Operations"})
            t_taken = await trashed("t_emp", {"id": e1, "email": "taken@x.io", "dept": None})
            t_orphan = await trashed("t_emp", {"id": e2, "email": "orphan@x.io", "dept": d2})
            t_ok = await trashed("t_emp", {"id": e3, "email": "50%_off@x.io", "dept": None}, by="bob@x.io")
            t_col = await trashed("t_emp", [{"_row_id": f"r{i}", "nickname": f"n{i}"} for i in range(150)], drop="Column", by=None)
            await conn.execute("INSERT INTO t_emp (id, email) VALUES (gen_random_uuid(), 'taken@x.io')")

            # --- reads: every drop type, the tables they came from, search, retention
            assert await trash.list_trash_tables() == ["t_dept", "t_emp"]
            page = await trash.list_trash_rows()
            assert page["total"] == 5 and page["retention_days"] == 45
            assert {r["id"]: r["drop_type"] for r in page["rows"]}[t_col] == "Column"
            assert (await trash.list_trash_rows(drop_type="Row"))["total"] == 4
            assert [r["id"] for r in (await trash.list_trash_rows(drop_type="Column"))["rows"]] == [t_col]
            with pytest.raises(Thrown) as bad_type:
                await trash.list_trash_rows(drop_type="Index")
            assert bad_type.value.status == 400 and bad_type.value.code == "bad_drop_type"
            # a column entry comes back trimmed: its name, how many values it holds, the first 100
            col = await trash.get_trash_row(t_col)
            assert col["column"] == "nickname" and col["value_count"] == 150 and len(col["snapshot"]) == 100
            assert col["snapshot"][0] == {"_row_id": "r0", "nickname": "n0"}
            assert (await trash.get_trash_row(t_dept))["snapshot"]["name"] == "Operations"
            with pytest.raises(Thrown) as not_row:
                await trash.restore_trash_row(t_col)
            assert not_row.value.status == 409 and "arc pgdb trash recover" in str(not_row.value)
            assert {r["id"]: r["label"] for r in page["rows"]}[t_dept] == "Operations"  # named by its snapshot (email when it has no name)
            assert (await trash.list_trash_rows(q="t%"))["rows"] == []  # % is literal, not a wildcard
            assert (await trash.list_trash_rows(q="ann_x"))["rows"] == []  # nor is _ ("ann@x.io" would match)
            assert [r["id"] for r in (await trash.list_trash_rows(q="BOB"))["rows"]] == [t_ok]  # who deleted it, any case
            assert (await trash.list_trash_rows(q="t_dept"))["total"] == 1 and (await trash.list_trash_rows(q="T_EMP"))["total"] == 4  # the table
            assert [r["id"] for r in (await trash.list_trash_rows(q=t_orphan[:13]))["rows"]] == [t_orphan]  # the trash id
            assert [r["id"] for r in (await trash.list_trash_rows(q=d1))["rows"]] == [t_dept]  # the deleted row's own id
            assert (await trash.list_trash_rows(q=str(datetime.now().year)))["total"] == 5  # when
            assert (await trash.list_trash_rows(q="email"))["rows"] == []  # a column name inside the snapshot is not a match
            assert (await trash.list_trash_rows(q="Operations"))["rows"] == []  # nor is a value inside it
            assert (await trash.list_trash_rows(table="t_dept"))["total"] == 1
            assert (await trash.list_trash_rows(q="nothing like this"))["rows"] == []

            # --- deleted between: after is inclusive, before is exclusive; the rows say what was dropped
            await conn.execute("UPDATE _trash SET deleted_at = now() - interval '10 days' WHERE id = $1::uuid", t_dept)
            now = datetime.now(timezone.utc)
            week_ago = (now - timedelta(days=7)).isoformat()
            assert {r["id"] for r in (await trash.list_trash_rows(deleted_after=week_ago, drop_type="Row"))["rows"]} == {t_taken, t_orphan, t_ok}
            assert [r["id"] for r in (await trash.list_trash_rows(deleted_before=week_ago))["rows"]] == [t_dept]
            assert (await trash.list_trash_rows(deleted_after=week_ago, deleted_before=week_ago))["total"] == 0
            for bad in ("yesterday", "2026-12-08T00:00:00"):  # not a timestamp; no time zone
                with pytest.raises(Thrown) as wrong:
                    await trash.list_trash_rows(deleted_after=bad)
                assert wrong.value.status == 400 and wrong.value.code == "bad_date"

            # --- restore: a refusal from the database is a 409 that says why
            with pytest.raises(Thrown) as unique:
                await trash.restore_trash_row(t_taken)
            assert unique.value.status == 409 and unique.value.code == "restore_conflict" and "taken@x.io" in str(unique.value)
            with pytest.raises(Thrown) as ref:
                await trash.restore_trash_row(t_orphan)
            assert ref.value.status == 409 and ref.value.code == "restore_reference_missing" and d2 in str(ref.value)
            assert await conn.fetchval("SELECT count(*) FROM _trash WHERE restored_at IS NULL AND drop_type = 'Row'") == 4  # nothing was lost

            # --- restore: success removes the entry, and a parent restored first lets its child follow
            assert await trash.restore_trash_row(t_dept) == {"id": d1, "table": "t_dept"}
            await conn.execute("UPDATE t_emp SET email = 'free@x.io' WHERE email = 'taken@x.io'")
            assert (await trash.restore_trash_row(t_taken))["table"] == "t_emp"
            assert await conn.fetchval("SELECT count(*) FROM t_emp WHERE email = 'taken@x.io'") == 1
            assert await conn.fetchval("SELECT count(*) FROM _trash WHERE id = $1::uuid", t_taken) == 0
            with pytest.raises(Thrown) as gone:
                await trash.restore_trash_row(t_taken)
            assert gone.value.status == 404

            # --- restore by filter: every deleted row the filter matches, in chunks; what cannot come back is passed over
            more = [await conn.fetchval("SELECT gen_random_uuid()::text") for _ in range(4)]
            batch = [await trashed("t_dept", {"id": m, "code": f"B{i}", "name": f"Bulk {i}"}) for i, m in enumerate(more)]
            clash = await trashed("t_dept", {"id": await conn.fetchval("SELECT gen_random_uuid()::text"), "code": "B1", "name": "Clash"})

            async def restore_all(**kw):
                out = {"changed": 0, "failed": 0, "chunks": 0, "error": None}
                after = None
                while True:
                    r = await trash.restore_trash_by_filter(after=after, **kw)
                    out["changed"] += r["changed"]
                    out["failed"] += r["skipped"]["failed"]
                    out["error"] = out["error"] or r["first_error"]
                    out["chunks"] += 1
                    after = r["next_cursor"]
                    if not after:
                        return out

            # B1 is taken twice over (the batch's own and "Clash"), so one of the two cannot be restored; the
            # column entry is never touched; chunks of two over six entries
            done = await restore_all(table="t_dept", limit=2)
            assert done["changed"] == 4 and done["failed"] == 1 and done["chunks"] == 3
            assert "B1" in done["error"] and "already has the same value" in done["error"]
            assert await conn.fetchval("SELECT count(*) FROM t_dept WHERE code LIKE 'B%'") == 4
            left = {r["id"] for r in (await trash.list_trash_rows())["rows"]}
            # the column drop and the t_emp rows were never reached; of the two B1 entries exactly one is still there
            assert left - {clash, batch[1]} == {t_col, t_orphan, t_ok}
            assert len(left & {clash, batch[1]}) == 1
            # the search narrows it the way the list does, and a table filter that matches nothing restores nothing
            assert (await restore_all(table="t_emp", q="no such entry"))["changed"] == 0
            assert (await trash.restore_trash_by_filter(limit=10_000))["next_cursor"] is None
        finally:
            await conn.execute("DROP TABLE IF EXISTS t_emp, t_dept, _trash CASCADE")
            await conn.close()

    asyncio.run(run())
