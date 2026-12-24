"""An import copies its file into _data_import_row before anything else. If that is cut short, the next run must read
the file again from the top: going on with the rows copied so far would lose the rest of the file silently."""

import asyncio
import importlib
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

import arc

API = Path(__file__).parent.parent / "api" / "data_import_api.py"


class Relay:
    """Just enough of arc.relay: one job row, and the rows copied from its file."""

    def __init__(self, stats, rows=0):
        self.job = {"id": "j", "status": "Failed", "direction": "Import", "table": "t", "file": "f", "stats": stats}
        self.rows = [f"old{i}" for i in range(rows)]
        self.queued = []

    whitelist = staticmethod(lambda **kw: lambda f: f)
    QueryError = type("QueryError", (Exception,), {})

    async def get(self, table, *a, **k):
        return {"storage": "local"} if table == "filerfile" else dict(self.job)

    async def list(self, table, **k):
        return [{"id": r} for r in self.rows[: k.get("limit")]]

    async def sql(self, statement, *args, **k):
        if "FOR NO KEY UPDATE" in statement:  # the job's row, locked while it is still in one of these statuses
            return [{"id": "j"}] if args[0] == "j" and self.job["status"] in args[1] else []
        assert statement == 'DELETE FROM "_data_import_row" WHERE job = $1' and args == ("j",)
        self.rows.clear()

    async def save_many(self, table, rows, **k):
        self.rows += [r["row_number"] for r in rows]

    async def save(self, table, data, **k):
        self.job.update(data)
        return dict(self.job)

    def enqueue(self, fn, *args):
        self.queued.append(fn.__name__)


@pytest.fixture
def load(monkeypatch):
    def load(*args, **kw):
        relay = Relay(*args, **kw)
        monkeypatch.setattr(arc, "relay", relay, raising=False)
        monkeypatch.setattr(arc, "tz", importlib.import_module("arc.tz"), raising=False)
        module = importlib.import_module("admin.jobs.data_import_job")

        async def read_all_rows(file_row):
            async def lines():
                for i in range(250):
                    yield [i]

            return ["n"], lines()

        monkeypatch.setattr(module, "read_all_rows", read_all_rows)
        return relay, module

    return load


@pytest.mark.parametrize("stats", [None, {}, {"total": None, "succeeded": 0, "failed": 0}])
def test_a_reading_that_was_cut_short_starts_again(load, stats):
    relay, module = load(stats, rows=100)
    asyncio.run(module._ensure_row_bookkeeping(relay.job))
    assert relay.rows == list(range(1, 251))
    assert relay.job["stats"]["total"] == 250


@pytest.mark.parametrize("total", [100, 0])  # 0: an empty file is a finished one
def test_a_finished_reading_is_left_alone(load, total):
    relay, module = load({"total": total, "succeeded": 0, "failed": 0}, rows=total)
    asyncio.run(module._ensure_row_bookkeeping(relay.job))
    assert relay.rows == [f"old{i}" for i in range(total)]


@pytest.mark.parametrize(
    ("stats", "status", "job"),
    [(None, "Queued", "_run_import_stage"), ({"total": 9, "succeeded": 4, "failed": 5}, "Running", "_run_import_commit")],
)
def test_retry_reads_an_unfinished_file_again_instead_of_importing_part_of_it(load, monkeypatch, stats, status, job):
    relay, _module = load(stats)
    spec = importlib.util.spec_from_file_location("_t_data_import_api", API)
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    monkeypatch.setattr(api, "_require_not_protected", lambda table: None)
    asyncio.run(api.resume_import("j"))
    assert (relay.job["status"], relay.queued) == (status, [job])
