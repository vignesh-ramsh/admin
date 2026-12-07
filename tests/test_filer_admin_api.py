"""What the File Manager page asks of the API, on a scratch PostgreSQL (ARC_TEST_PG_DSN; skipped otherwise).

`cursor_page` runs for real against filer's own `filerfile` schema file; only the database calls and the link
signing are faked."""

import asyncio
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
FILER_SCHEMAS = Path(__file__).resolve().parents[2] / "filer" / "schemas"


class Thrown(Exception):
    def __init__(self, message, status=None, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


def _load():
    spec = importlib.util.spec_from_file_location("_t_filer_admin_api", API / "filer_admin_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_file_list_counts_links_and_usage(monkeypatch):
    import asyncpg
    from pgdb.model import load_schemas_dir

    schemas = {s.table: s for s in load_schemas_dir(FILER_SCHEMAS, plugin="filer")}
    schema = schemas["filerfile"]

    async def run():
        conn = await asyncpg.connect(DSN)
        await conn.set_type_codec("jsonb", encoder=json.dumps, decoder=json.loads, schema="pg_catalog")

        async def sql(query, *args):
            return [dict(r) for r in await conn.fetch(query, *args)]

        async def sql_val(query, *args):
            return await conn.fetchval(query, *args)

        async def get(table, where, fields):
            row = await conn.fetchrow('SELECT * FROM "filerfile" WHERE file_id = $1', where["file_id"])
            return dict(row) if row else None

        signed: list[str] = []

        async def sign_url(file_id):
            signed.append(file_id)
            return f"/files/{file_id}?sig=x"

        relay = SimpleNamespace(
            throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f), sql=sql, sql_val=sql_val, get=get,
            all_columns=lambda table: [f.name for f in schema.all_fields()],
        )
        owner_fields = [SimpleNamespace(name="avatar", type="FILE"), SimpleNamespace(name="docs", type="MULTIFILE"), SimpleNamespace(name="name", type="STRING")]
        pgdb = SimpleNamespace(
            schema=lambda table: schemas[table], ref_columns=lambda: {},
            schemas=lambda: [SimpleNamespace(table="t_owner", fields=owner_fields), SimpleNamespace(table="t_unmigrated", fields=owner_fields)],
        )
        filer = SimpleNamespace(sign_url=sign_url, default_link_ttl_seconds=lambda: 900)
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "pgdb", pgdb, raising=False)
        monkeypatch.setattr(arc, "filer", filer, raising=False)
        api = _load()

        try:
            await conn.execute('DROP TABLE IF EXISTS "filerfile", "t_owner", "_field_registry" CASCADE')
            await conn.execute(
                'CREATE TABLE "filerfile" (id uuid primary key default gen_random_uuid(), file_id text, storage text, storage_key text, original_filename text, '
                "content_type text, size_bytes bigint, checksum text, private boolean, status text, deleted_at timestamptz, path text, "
                "created_at timestamptz default now(), updated_at timestamptz default now(), created_by text, updated_by text, _state int default 0)"
            )
            await conn.execute('CREATE TABLE "_field_registry" ("table" text)')
            await conn.execute("INSERT INTO \"_field_registry\" VALUES ('t_owner')")
            await conn.execute('CREATE TABLE "t_owner" (id uuid primary key default gen_random_uuid(), avatar text, docs jsonb, name text)')
            now = datetime.now(timezone.utc)

            async def put(file_id, name, ctype, size, status="clean", private=True, path="ungrouped", by="ada@example.com", ago=0):
                await conn.execute(
                    'INSERT INTO "filerfile" (file_id, storage, storage_key, original_filename, content_type, size_bytes, checksum, private, status, path, created_at, created_by) '
                    "VALUES ($1,'local',$2,$3,$4,$5,'sum',$6,$7,$8,$9,$10)",
                    file_id, "k/" + file_id, name, ctype, size, private, status, path, now - timedelta(minutes=ago), by,
                )

            await put("f1", "logo.png", "image/png", 100, ago=1)
            await put("f2", "contract.pdf", "application/pdf", 200, ago=2, path="hr/contracts")
            await put("f3", "stock.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 300, ago=3, by="bob@example.com")
            await put("f4", "prices.csv", "text/csv", 400, "pending", ago=4)
            await put("f5", "bad.exe.pdf", "application/pdf", 500, "infected", ago=5)
            await put("f6", "old.pdf", "application/pdf", 600, "deleted", ago=6)

            # --- the list signs nothing when it is asked for icons only
            page = await api.list_filer_files(with_urls=False)
            assert [r["file_id"] for r in page["rows"]] == ["f1", "f2", "f3", "f4", "f5", "f6"]
            assert page["total"] == 6 and all("url" not in r for r in page["rows"]) and signed == []
            # --- the classic console still gets its urls, for servable files only
            classic = await api.list_filer_files()
            assert {r["file_id"]: r["url"] for r in classic["rows"] if r["url"]} == {"f1": "/files/f1?sig=x", "f2": "/files/f2?sig=x", "f3": "/files/f3?sig=x"}
            # --- filters: type, deleted, search by name, folder and uploader, status, access
            ids = lambda page: [r["file_id"] for r in page["rows"]]  # noqa: E731
            assert ids(await api.list_filer_files(kind="image", with_urls=False)) == ["f1"]
            assert ids(await api.list_filer_files(kind="sheet", with_urls=False)) == ["f3", "f4"]
            assert ids(await api.list_filer_files(kind="doc", with_urls=False)) == ["f2", "f5", "f6"]
            assert "f6" not in ids(await api.list_filer_files(hide_deleted="true", with_urls=False))
            assert ids(await api.list_filer_files(status="deleted", hide_deleted=True, with_urls=False)) == ["f6"]
            assert ids(await api.list_filer_files(q="contracts", with_urls=False)) == ["f2"]
            assert ids(await api.list_filer_files(q="bob", with_urls=False)) == ["f3"]
            assert ids(await api.list_filer_files(q="100%", with_urls=False)) == []  # a literal %, not a wildcard
            assert ids(await api.list_filer_files(kind="sheet", q="csv", hide_deleted=True, with_urls=False)) == ["f4"]
            with pytest.raises(Thrown):
                await api.list_filer_files(kind="video")
            # --- paging by cursor keeps the filters
            first = await api.list_filer_files(limit=2, with_urls=False)
            second = await api.list_filer_files(limit=2, after=first["next_cursor"], with_urls=False)
            assert ids(first) + ids(second) == ["f1", "f2", "f3", "f4"] and second["next_cursor"]

            # --- counts
            counts = await api.count_filer_files()
            assert counts["by_status"] == {"clean": 3, "pending": 1, "infected": 1, "deleted": 1}
            assert counts["by_kind"] == {"image": 1, "sheet": 2, "doc": 2}
            assert counts["files"] == 5 and counts["bytes"] == 1500  # the deleted one is not held

            # --- one file's link, made on demand
            assert await api.get_filer_file_url("f1") == {"url": "/files/f1?sig=x", "private": True, "expires_in": 900}
            await conn.execute("UPDATE filerfile SET private = false WHERE file_id = 'f2'")
            assert (await api.get_filer_file_url("f2"))["expires_in"] is None
            for file_id, status in (("f4", 409), ("f5", 409), ("f6", 409), ("nope", 404)):
                with pytest.raises(Thrown) as e:
                    await api.get_filer_file_url(file_id)
                assert e.value.status == status

            # --- where a file is used: a FILE field and a MULTIFILE entry, only in migrated tables
            await conn.execute("INSERT INTO t_owner (avatar, docs, name) VALUES ('f1', NULL, 'Ada'), (NULL, $1, 'Bob'), (NULL, NULL, 'Cy')", [{"label": "id", "fileid": "f3"}, {"label": "x", "fileid": "f1"}])
            used = await api.get_filer_file_usage("f1")
            assert sorted((r["table"], r["field"]) for r in used["rows"]) == [("t_owner", "avatar"), ("t_owner", "docs")] and not used["more"]
            assert (await api.get_filer_file_usage("f2")) == {"rows": [], "more": False}
        finally:
            await conn.execute('DROP TABLE IF EXISTS "filerfile", "t_owner", "_field_registry" CASCADE')
            await conn.close()

    asyncio.run(run())
