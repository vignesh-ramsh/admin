"""list_data_jobs and count_data_jobs_by_status: what the Import / Export page asks of them.

The page-and-filter plumbing is checked with a fake cursor_page; the SQL it hands over (the search clause)
is run for real when ARC_TEST_PG_DSN points at a scratch database."""

import asyncio
import importlib
import importlib.util
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).resolve().parent.parent / "api"
DSN = os.environ.get("ARC_TEST_PG_DSN")


class Thrown(Exception):
    pass


def _throw(message, **kw):
    raise Thrown(message)


def _relay(**extra):
    return SimpleNamespace(
        throw=_throw,
        QueryError=Exception,
        whitelist=lambda **kw: (lambda f: f),
        all_columns=lambda table: ["id", "table", "direction", "status", "file"],
        **extra,
    )


def _load(monkeypatch, **relay_extra):
    monkeypatch.setattr(arc, "relay", _relay(**relay_extra), raising=False)
    monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda table: object()), raising=False)
    spec = importlib.util.spec_from_file_location("_t_data_jobs_api", API / "data_jobs_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _capture(module, monkeypatch, rows):
    seen = {}

    async def fake_cursor_page(table, schema, **kw):
        seen.update(kw)
        return rows, None, len(rows)

    monkeypatch.setattr(module, "cursor_page", fake_cursor_page)
    return seen


def test_status_accepts_several_values_and_refuses_unknown_ones(monkeypatch):
    async def relay_list(*a, **k):
        return []

    module = _load(monkeypatch, list=relay_list)
    seen = _capture(module, monkeypatch, [])

    asyncio.run(module.list_data_jobs(status="Queued, Running"))
    assert seen["filters"] == {"status": {"in": ["Queued", "Running"]}}
    asyncio.run(module.list_data_jobs(status="Failed"))
    assert seen["filters"] == {"status": "Failed"}
    asyncio.run(module.list_data_jobs())
    assert seen["filters"] is None
    assert seen["order_by"] == ("id", True)  # newest first: the id is a UUIDv7

    for bad in ("Nope", "Queued,Nope", ","):
        with pytest.raises(Thrown):
            asyncio.run(module.list_data_jobs(status=bad))
    with pytest.raises(Thrown):
        asyncio.run(module.list_data_jobs(direction="Sideways"))


def test_search_is_escaped_and_bound(monkeypatch):
    async def relay_list(*a, **k):
        return []

    module = _load(monkeypatch, list=relay_list)
    seen = _capture(module, monkeypatch, [])

    asyncio.run(module.list_data_jobs(q="  50%_off "))
    assert seen["extra_params"] == ["%50\\%\\_off%"]
    assert "$1" in seen["extra_where"] and "50" not in seen["extra_where"]  # the text only ever travels as a parameter
    asyncio.run(module.list_data_jobs(q="   "))
    assert seen["extra_where"] == ""


def test_import_rows_carry_the_uploaded_file_name_in_one_lookup(monkeypatch):
    lookups = []

    async def relay_list(table, *, fields, filters, limit):
        lookups.append((table, filters))
        return [{"id": "f1", "original_filename": "deals.csv"}]

    module = _load(monkeypatch, list=relay_list)
    rows = [
        {"id": "j1", "direction": "Import", "file": "f1"},
        {"id": "j2", "direction": "Import", "file": "f1"},
        {"id": "j3", "direction": "Import", "file": "gone"},
        {"id": "j4", "direction": "Export", "file": "f9"},
        {"id": "j5", "direction": "Import", "file": None},
    ]
    _capture(module, monkeypatch, rows)

    result = asyncio.run(module.list_data_jobs())

    assert [r["file_name"] for r in result["rows"]] == ["deals.csv", "deals.csv", None, None, None]
    assert lookups == [("filerfile", {"id": {"in": ["f1", "gone"]}})]  # one query, export files not asked for


def test_counts_include_every_status_even_with_no_jobs(monkeypatch):
    async def sql(query, *args):
        return [{"status": "Running", "n": 2}, {"status": "Failed", "n": 5}, {"status": "Legacy", "n": 9}]

    module = _load(monkeypatch, sql=sql)
    counts = asyncio.run(module.count_data_jobs_by_status())["counts"]

    assert counts == {"Queued": 0, "PendingReview": 0, "Running": 2, "Completed": 0, "CompletedWithErrors": 0, "Failed": 5}


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_the_search_clause_runs_on_postgres(monkeypatch):
    import asyncpg

    async def relay_list(*a, **k):
        return []

    module = _load(monkeypatch, list=relay_list)
    seen = _capture(module, monkeypatch, [])
    asyncio.run(module.list_data_jobs(q="deal"))
    where_deal, params_deal = seen["extra_where"], list(seen["extra_params"])
    asyncio.run(module.list_data_jobs(q="100%"))
    where_pct, params_pct = seen["extra_where"], list(seen["extra_params"])

    async def run():
        conn = await asyncpg.connect(DSN)
        try:
            await conn.execute('DROP TABLE IF EXISTS _t_jobs')
            await conn.execute('CREATE TABLE _t_jobs ("table" text, created_by text)')
            await conn.execute("INSERT INTO _t_jobs VALUES ('deal', 'ann@x.io'), ('customer', 'Deal Maker'), ('product', 'bob@x.io'), ('p100x', 'c')")
            found = await conn.fetch(f'SELECT "table" FROM _t_jobs WHERE {where_deal}', *params_deal)
            assert sorted(r["table"] for r in found) == ["customer", "deal"]  # table or person, any case
            literal = await conn.fetch(f'SELECT "table" FROM _t_jobs WHERE {where_pct}', *params_pct)
            assert literal == []  # a % in the text is not a wildcard
        finally:
            await conn.execute("DROP TABLE IF EXISTS _t_jobs")
            await conn.close()

    asyncio.run(run())


def test_the_real_job_schema_and_real_pagination_accept_the_page_query(monkeypatch):
    """The fakes above would not notice a sort column the table does not have (created_at: a system table
    declares only its own columns), which made every list call a 500. This runs the real cursor_page against
    the real schema file, with only the database calls faked."""
    from pgdb.model import load_schemas_dir

    schemas = load_schemas_dir(API.parent / "schemas", plugin="admin")
    schema = next(s for s in schemas if s.table == "_data_import_export_job")
    sent = []

    async def sql(query, *args):
        sent.append(query)
        return []

    async def sql_val(query, *args):
        return 0

    async def relay_list(*a, **k):
        return []

    module = _load(monkeypatch, list=relay_list, sql=sql, sql_val=sql_val)
    monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda table: schema, ref_columns=lambda: {}), raising=False)
    monkeypatch.setattr(module, "arc", arc)
    monkeypatch.setattr(arc.relay, "all_columns", lambda table: [f.name for f in schema.all_fields()], raising=False)

    result = asyncio.run(module.list_data_jobs(status="Queued,Running", q="deal"))

    assert result == {"rows": [], "next_cursor": None, "total": 0}
    assert 'ORDER BY "id" DESC' in sent[-1]
