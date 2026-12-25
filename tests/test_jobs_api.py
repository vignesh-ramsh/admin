"""What the Jobs page asks of the API, on a scratch PostgreSQL (ARC_TEST_PG_DSN; skipped otherwise).

`cursor_page` runs for real against relay's own `_job_log` schema file; only the database calls are faked
onto the scratch connection."""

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
RELAY_SCHEMAS = Path(__file__).resolve().parents[2] / "relay" / "schemas"


class Thrown(Exception):
    def __init__(self, message, status=None, code=None):
        super().__init__(message)
        self.status, self.code = status, code


def _throw(message, status=400, code=None, **kw):
    raise Thrown(message, status, code)


def _load():
    spec = importlib.util.spec_from_file_location("_t_jobs_api", API / "jobs_api.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_without_lineup_there_is_nothing_scheduled(monkeypatch):
    monkeypatch.setattr(arc, "relay", SimpleNamespace(throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f)), raising=False)
    monkeypatch.delattr(arc, "lineup", raising=False)
    assert asyncio.run(_load().list_scheduled_jobs()) == []


@pytest.mark.skipif(not DSN, reason="ARC_TEST_PG_DSN not set")
def test_scheduled_runs_stats_and_log(monkeypatch):
    import asyncpg
    from pgdb.model import load_schemas_dir

    schemas = {s.table: s for s in load_schemas_dir(RELAY_SCHEMAS, plugin="relay")}
    schema = schemas["_job_log"]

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

        async def list_(table, *, fields, filters, limit):
            row = await conn.fetchrow('SELECT * FROM "_job_log" WHERE id = $1::uuid', filters["id"])
            return [dict(row)] if row else []

        relay = SimpleNamespace(
            throw=_throw, QueryError=Exception, whitelist=lambda **kw: (lambda f: f),
            sql=sql, sql_one=sql_one, sql_val=sql_val, list=list_,
            all_columns=lambda table: [f.name for f in schema.all_fields()],
        )
        lineup = SimpleNamespace(scheduled_tasks=lambda: [
            {"task_name": "crm.sync", "queue": "default", "cron": "0 * * * *"},
            {"task_name": "hr.accrue", "queue": "maintenance", "cron": "0 1 1 * *"},
            {"task_name": "idle.task", "queue": "default", "cron": "*/5 * * * *"},
        ])
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "lineup", lineup, raising=False)
        monkeypatch.setattr(arc, "pgdb", SimpleNamespace(schema=lambda table: schemas[table], ref_columns=lambda: {}), raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        jobs = _load()

        try:
            await conn.execute('DROP TABLE IF EXISTS "_job_log" CASCADE')
            await conn.execute(
                'CREATE TABLE "_job_log" (id uuid primary key default gen_random_uuid(), task_name text, queue text, executor text, job_type text, queued_by text, '
                "status text, error text, started_at timestamptz, finished_at timestamptz, duration_ms int, request_id text, triggered_by text, task_id text, payload jsonb, "
                "claimed_by text, lease_expires_at timestamptz, queued_at timestamptz, claim_token text)"
            )
            now = datetime.now(timezone.utc)

            async def job(task, status="success", ago=timedelta(minutes=5), job_type="Scheduler", queue="default", error=None, executor="lineup"):
                started = now - ago
                finished = None if status in ("Running", "Queued") else started + timedelta(seconds=2)
                return str(
                    await conn.fetchval(
                        'INSERT INTO "_job_log" (task_name, queue, executor, job_type, status, error, started_at, finished_at, duration_ms, queued_at) '
                        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id",
                        task, queue, executor, job_type, status, error,
                        None if status == "Queued" else started, finished, None if finished is None else 2000, started,
                    )
                )

            for i in range(15):  # more runs than the page keeps
                await job("crm.sync", ago=timedelta(hours=i + 1))
            failed_id = await job("hr.accrue", "failed", ago=timedelta(hours=2), error="Traceback...\nTaskError: boom", queue="maintenance")
            await job("hr.accrue", ago=timedelta(days=3), job_type="Task")
            await job("other.task", "Running", ago=timedelta(minutes=1))
            await job("other.task", "Queued", ago=timedelta(seconds=10), executor="relay")

            # --- scheduled tasks: one query, newest first, capped, the idle one has none
            scheduled = {s["task_name"]: s for s in await jobs.list_scheduled_jobs()}
            assert len(scheduled["crm.sync"]["recent_runs"]) == jobs.RECENT_RUNS
            assert scheduled["crm.sync"]["last_status"] == "success"
            starts = [r["started_at"] for r in scheduled["crm.sync"]["recent_runs"]]
            assert starts == sorted(starts, reverse=True)
            assert [r["status"] for r in scheduled["hr.accrue"]["recent_runs"]] == ["failed", "success"]  # a hand-queued run counts too
            assert scheduled["hr.accrue"]["last_status"] == "failed" and scheduled["hr.accrue"]["recent_runs"][0]["id"] == failed_id
            assert scheduled["idle.task"]["recent_runs"] == [] and scheduled["idle.task"]["last_run_at"] is None

            # --- stats
            stats = await jobs.get_job_stats()
            assert stats["counts"] == {"Queued": 1, "Running": 1, "success": 16, "failed": 1, "cancelled": 0}
            assert stats["failed_24h"] == 1 and stats["latest_failed"] == {"id": failed_id, "task_name": "hr.accrue"}
            assert stats["runs_24h"] == 18 and stats["manual_24h"] == 0 and stats["queues"] == ["default", "maintenance"]

            # --- the log: real schema, real pagination
            page = await jobs.list_job_log(limit=5)
            assert len(page["rows"]) == 5 and page["next_cursor"] and page["total"] == 19
            assert (await jobs.list_job_log(status="failed"))["total"] == 1
            assert (await jobs.list_job_log(status="Running", job_type="Scheduler"))["total"] == 1
            assert (await jobs.list_job_log(queue="maintenance"))["total"] == 1
            assert (await jobs.list_job_log(q="boom"))["total"] == 1  # the error text
            assert (await jobs.list_job_log(q="CRM"))["total"] == 15
            assert (await jobs.list_job_log(executor="relay"))["total"] == 1

            # --- one run
            one = await jobs.get_job_run(failed_id)
            assert one["task_name"] == "hr.accrue" and "boom" in one["error"]
            with pytest.raises(Thrown) as missing:
                await jobs.get_job_run("00000000-0000-0000-0000-000000000000")
            assert missing.value.status == 404
        finally:
            await conn.execute('DROP TABLE IF EXISTS "_job_log" CASCADE')
            await conn.close()

    asyncio.run(run())
