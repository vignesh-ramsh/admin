"""Jobs — Scheduled Jobs (live config) + Execution Log (history), both
covering background/scheduled work regardless of which mechanism actually
ran it (docs/arc.MD §3.11/§3.15).

`_job_log` is owned by `relay`, not `admin` — reading it is a plain
`arc.relay.list()` Query Engine call, no different from reading any other
table (§3.9: ownership only matters for migration/diffing, never for
reads). It's already invisible to the generic Data Browser, since `relay`
is already in `DATA_BROWSER_EXCLUDED_PLUGINS` (admin/_exclusions.py) —
this page is the dedicated place for it instead, same reasoning as
Users/Roles/Sessions/Access Keys getting their own screens rather than
being browsed generically.

`arc.lineup` is genuinely optional — `hasattr(arc, "lineup")`, not
`arc.admin`'s own installed-plugins list, since lineup may not be
installed at all; every function here degrades to an empty result rather
than erroring when it isn't."""

import arc

from admin._pagination import cursor_page


#: How many of a task's latest runs `list_scheduled_jobs` returns with it (the page's run strip and chart).
RECENT_RUNS = 12
_WHEN = "COALESCE(finished_at, started_at, queued_at)"


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_scheduled_jobs() -> list[dict]:
    """Every task currently carrying a cron schedule (live config, not history), each with its
    `recent_runs`: its latest RECENT_RUNS executions of any kind (scheduled or queued by hand), newest
    first, as {id, status, started_at, finished_at, duration_ms}. `last_run_at` / `last_status` are the
    newest of them. All the runs come from ONE query for every task (a window over the log), not one
    per task."""
    if not hasattr(arc, "lineup"):
        return []
    entries = arc.lineup.scheduled_tasks()
    names = sorted({entry["task_name"] for entry in entries})
    runs: dict[str, list[dict]] = {name: [] for name in names}
    if names:
        rows = await arc.relay.sql(
            "SELECT id, task_name, status, started_at, finished_at, queued_at, duration_ms FROM ("
            f"SELECT *, row_number() OVER (PARTITION BY task_name ORDER BY {_WHEN} DESC, id DESC) AS rn "
            'FROM "_job_log" WHERE task_name = ANY($1::text[])) ranked WHERE rn <= $2 '
            f"ORDER BY task_name, {_WHEN} DESC, id DESC",
            names,
            RECENT_RUNS,
        )
        for row in rows:
            runs[row["task_name"]].append(
                {
                    "id": str(row["id"]),
                    "status": row["status"],
                    "started_at": row["started_at"] or row["queued_at"],
                    "finished_at": row["finished_at"],
                    "duration_ms": row["duration_ms"],
                }
            )
    return [
        {
            **entry,
            "recent_runs": runs[entry["task_name"]],
            "last_run_at": (runs[entry["task_name"]][0]["finished_at"] or runs[entry["task_name"]][0]["started_at"]) if runs[entry["task_name"]] else None,
            "last_status": runs[entry["task_name"]][0]["status"] if runs[entry["task_name"]] else None,
        }
        for entry in entries
    ]


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_job_stats() -> dict:
    """What the Jobs page's tiles and filters need, from one scan of the log:
      counts            {Queued, Running, success, failed, cancelled: n} over everything the log still holds
      runs_24h          runs that finished, or started, in the last 24 hours
      failed_24h        of those, the failed ones
      manual_24h        of those, the ones queued by hand or by another task (job_type "Task")
      latest_failed     {id, task_name} of the newest failed run in the last 24 hours, or null
      queues            every queue name the log has seen"""
    since = arc.tz.ago(hours=24)
    counted = await arc.relay.sql(
        "SELECT "
        "count(*) FILTER (WHERE status = 'Queued') AS queued, "
        "count(*) FILTER (WHERE status = 'Running') AS running, "
        "count(*) FILTER (WHERE status = 'success') AS success, "
        "count(*) FILTER (WHERE status = 'failed') AS failed, "
        "count(*) FILTER (WHERE status = 'cancelled') AS cancelled, "
        f"count(*) FILTER (WHERE {_WHEN} >= $1) AS runs_24h, "
        f"count(*) FILTER (WHERE status = 'failed' AND {_WHEN} >= $1) AS failed_24h, "
        f"count(*) FILTER (WHERE job_type = 'Task' AND {_WHEN} >= $1) AS manual_24h "
        'FROM "_job_log"',
        since,
    )
    row = counted[0]
    failed = await arc.relay.sql(
        f"SELECT id, task_name FROM \"_job_log\" WHERE status = 'failed' AND {_WHEN} >= $1 ORDER BY {_WHEN} DESC, id DESC LIMIT 1",
        since,
    )
    latest = failed[0] if failed else None
    queues = await arc.relay.sql('SELECT DISTINCT queue FROM "_job_log" WHERE queue IS NOT NULL ORDER BY queue')
    return {
        "counts": {key: row[key.lower()] for key in ("Queued", "Running", "success", "failed", "cancelled")},
        "runs_24h": row["runs_24h"],
        "failed_24h": row["failed_24h"],
        "manual_24h": row["manual_24h"],
        "latest_failed": {"id": str(latest["id"]), "task_name": latest["task_name"]} if latest else None,
        "queues": [r["queue"] for r in queues],
    }


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_job_run(run_id: str) -> dict:
    """One execution, with every column (traceback, payload, worker, lease)."""
    rows = await arc.relay.list("_job_log", fields=arc.relay.all_columns("_job_log"), filters={"id": run_id}, limit=1)
    if not rows:
        arc.relay.throw("Run not found.", status=404, code="not_found")
    return rows[0]


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def run_failed_job(task_name: str) -> dict:
    """Queue a scheduled task now, because its latest run failed. Only then: while it is queued or running, or
    when it succeeded, there is nothing to repeat."""
    entries = arc.lineup.scheduled_tasks() if hasattr(arc, "lineup") else []
    if task_name not in {entry["task_name"] for entry in entries}:
        arc.relay.throw("Scheduled task not found.", status=404, code="not_found")
    # Held until the new run is saved, so that a second click finds it
    async with arc.relay.lock(f"admin:run-job:{task_name}"):
        runs = await arc.relay.sql(
            'SELECT status FROM "_job_log" WHERE task_name = $1 '
            f"ORDER BY status IN ('Queued', 'Running') DESC, {_WHEN} DESC, id DESC LIMIT 1",
            task_name,
        )
        latest = runs[0] if runs else None
        if latest and latest["status"] in ("Queued", "Running"):
            arc.relay.throw("This task is already running or waiting for a worker.", status=409, code="in_progress")
        if not latest or latest["status"] != "failed":
            arc.relay.throw("The latest run of this task did not fail.", status=409, code="not_failed")
        arc.relay.enqueue(arc.lineup.registered(task_name))
    return {"ok": True}


def _escape_like(value: str) -> str:
    """Same escaping every other admin search makes: a literal % or _ must not become a wildcard."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_job_log(
    status: str | None = None,
    job_type: str | None = None,
    executor: str | None = None,
    task_name: str | None = None,
    after: str | None = None,
    limit: int = 50,
    queue: str | None = None,
    claimed_by: str | None = None,
    q: str | None = None,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total}, same shape every
    other list endpoint now returns. `queue` and `claimed_by` (the worker) are
    exact matches; `q` is free text over the task name and the error."""
    filters: dict = {}
    if queue:
        filters["queue"] = queue
    if claimed_by:
        filters["claimed_by"] = claimed_by
    if status:
        filters["status"] = status
    if job_type:
        filters["job_type"] = job_type
    if executor:
        filters["executor"] = executor
    if task_name:
        filters["task_name"] = {"contains": task_name}
    # limit arrives as a plain query-string string over GET/QUERY (relay's
    # kwarg merging never coerces beyond that) — asyncpg rejects a numeric
    # STRING outright. Same bug/fix already applied to filer_api.py,
    # filer_admin_api.py, and audit_api.py this session.
    extra_where, extra_params = "", []
    if q:
        extra_where = "(task_name ILIKE $1 ESCAPE '\\' OR error ILIKE $1 ESCAPE '\\')"
        extra_params = [f"%{_escape_like(q)}%"]
    rows, next_cursor, total = await cursor_page(
        "_job_log",
        arc.pgdb.schema("_job_log"),
        fields=arc.relay.all_columns("_job_log"),
        filters=filters or None,
        order_by=("finished_at", True),
        after=after,
        limit=int(limit),
        extra_where=extra_where,
        extra_params=extra_params,
    )
    return {"rows": rows, "next_cursor": next_cursor, "total": total}
