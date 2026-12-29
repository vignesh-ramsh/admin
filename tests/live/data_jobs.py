"""Import and export as a named user, with a real worker; and an import whose reading of the file is cut short."""

import asyncio
import csv
import io
import sys
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import arc
import lineup
from arc.testing import lineup_worker, run_checks, until
from relay.ambient import _call_context
from relay.shapes import CallContext

JOBS = "_data_import_export_job"
ENDED = ("Completed", "CompletedWithErrors", "Failed")


class Crash(BaseException):
    """The process dies: nothing in the job may handle it."""


async def read_job(id):
    return dict((await arc.pgdb.fetch(f'SELECT * FROM "{JOBS}" WHERE id = $1', id))[0])


async def job_until(id, *statuses):
    return await until(lambda: read_job(id), lambda job: job["status"] in statuses)


async def rows_like(prefix):
    return await arc.pgdb.fetch_val("SELECT count(*) FROM trialorder WHERE number LIKE $1", prefix + "%")


async def copied(id):
    """(rows copied from the file, how many different ones)"""
    row = (await arc.pgdb.fetch("SELECT count(*) a, count(DISTINCT row_number) b FROM _data_import_row WHERE job = $1", id))[0]
    return row["a"], row["b"]


async def upload(prefix, count, too_long=None):
    """A file of `count` rows. Row `too_long` does not fit its column."""
    numbers = (prefix + ("x" * 60 if i == too_long else str(i)) for i in range(count))
    content = "number,customer\n" + "".join(f"{number},c\n" for number in numbers)
    return await arc.filer.upload(content.encode(), filename=f"{prefix}.csv", content_type="text/csv", private=True)


async def start_import(prefix, count, on_error="skip", too_long=None):
    file = await upload(prefix, count, too_long)
    return await arc.relay.call(
        "admin.start_import", table="trialorder", file=file["file_id"], match_on=None, import_type="insert", on_error=on_error,
        column_mapping={"number": "number", "customer": "customer"},
    )  # fmt: skip


async def imports(check):
    for on_error, too_long, status, written, kept in (("skip", 7, "CompletedWithErrors", 2999, 1), ("abort", None, "Completed", 3000, 0)):
        job = await start_import(f"{on_error}-", 3000, on_error, too_long)
        state = await job_until(job["id"], "PendingReview", "Failed")
        got = state["status"], state["stats"]["failed"]
        check(f"import ({on_error}): read and checked, waits for review", got == ("PendingReview", kept), state)
        progress = set()

        async def watch(job=job, progress=progress):
            state = await read_job(job["id"])
            progress.add(str(state["stats"]))
            return state

        await arc.relay.call("admin.commit_import", job_id=str(job["id"]))
        state = await until(watch, lambda state: state["status"] in ENDED, 40)
        got = state["status"], await rows_like(f"{on_error}-"), (await copied(job["id"]))[0]
        check(f"import ({on_error}): {written} rows in, {kept} kept as failed", got == (status, written, kept), (got, state))
        if on_error == "skip":  # abort has few steps, easy to miss when looking now and then: see write_stage
            check(f"import ({on_error}): progress can be seen while it runs", len(progress) > 2, progress)


async def imports_by_link(check):
    """The rows are found by a link column. A file has the id as text, the table has it as a UUID."""
    for on_error in ("skip", "abort"):
        for column in ("note", "note_title"):
            titles = [f"{on_error}-{column}-{i}" for i in range(3)]
            ids = [str((await arc.relay.save("trialnote", {"title": title}))["id"]) for title in titles]
            links = ids if column == "note" else titles
            await arc.pgdb.execute("DELETE FROM trialline")
            await arc.relay.save_many("trialline", [{column: link, "item": "old"} for link in links])
            for import_type in ("update", "upsert"):
                content = "link,what\n" + "".join(f"{link},{import_type}\n" for link in links)
                file = await arc.filer.upload(content.encode(), filename="links.csv", content_type="text/csv", private=True)
                job = await arc.relay.call(
                    "admin.start_import", table="trialline", file=file["file_id"], match_on=[column], import_type=import_type,
                    on_error=on_error, column_mapping={"link": column, "what": "item"},
                )  # fmt: skip
                await job_until(job["id"], "PendingReview", "Failed")
                await arc.relay.call("admin.commit_import", job_id=str(job["id"]))
                state = await job_until(job["id"], *ENDED)
                items = [row["item"] for row in await arc.pgdb.fetch("SELECT item FROM trialline")]
                got = state["status"], state["stats"]["succeeded"], items
                check(f"{import_type} by {column} ({on_error}): the 3 rows are changed, none added", got == ("Completed", 3, [import_type] * 3), got)


async def exports(check):
    job = await arc.relay.call("admin.start_export", table="trialorder", fields=["number"], format="csv")
    state = await job_until(job["id"], "Completed", "Failed")
    check("export: finished, with its file", state["status"] == "Completed" and state["file"], state)


async def exported(**options):
    """The rows of a CSV export of trialline, without the heading, once the job has ended; or its error."""
    job = await arc.relay.call("admin.start_export", table="trialline", format="csv", **options)
    state = await job_until(job["id"], "Completed", "Failed")
    if state["status"] == "Failed":
        return state["error"]
    file = await arc.relay.get("filerfile", state["file"], ["file_id"])
    _, content = await arc.filer.read_file(file["file_id"])
    return list(csv.reader(io.StringIO(content.decode())))[1:]


async def listed(**options):
    """The ids the Data Browser shows for the same request, scrolled to the end."""
    ids, after = [], None
    while True:
        page = await arc.relay.call("admin.list_rows", table="trialline", limit=200, after=after, with_total=False, **options)
        ids += [str(row["id"]) for row in page["rows"]]
        if (after := page["next_cursor"]) is None:
            return ids


async def exports_in_order(check):
    """An export has the rows of the list it was started from, in the list's order. 1,200 rows: more than two batches."""
    await arc.pgdb.execute("DELETE FROM trialline")
    noon = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
    await arc.relay.save_many(
        "trialline",
        [
            {
                "item": (None, "b", "a", "c")[i % 4], "price": None if i % 7 == 0 else Decimal(i % 5),
                "day": date(2026, 1, 1) + timedelta(days=i % 30), "due": noon + timedelta(hours=i % 50),
            }
            for i in range(1200)
        ],
    )  # fmt: skip
    some = (await listed(order_by=["item"]))[100:900:80]
    for name, options in (
        ("no sort", {}),
        ("one column", {"order_by": ["-price"]}),
        ("by id, last first", {"order_by": ["-id"]}),
        ("several columns, a search", {"order_by": ["item", "-price", "day"], "search": ["a"]}),
        ("selected rows", {"order_by": ["-price"], "filters": {"id": {"in": some}}}),
        ("a date filter", {"order_by": ["-day"], "filters": {"day": {"gte": "2026-01-10"}}}),
        ("a time filter", {"order_by": ["due"], "filters": {"due": {"gte": "2026-01-02T00:00:00Z"}}}),
        ("a number filter", {"order_by": ["item"], "filters": {"price": {"gt": "2"}}}),
    ):
        rows, ids = await exported(fields=["id", "item"], **options), await listed(**options)
        got = rows if isinstance(rows, str) else (len(rows), [row[0] for row in rows] == ids)
        check(f"export ({name}): the list's rows, in the list's order", got == (len(ids), True) and ids, (got, len(ids)))
    rows = await exported(fields=["item"], order_by=["-item"])
    check("export: sorted without the id among its columns", [row[0] for row in rows] == [""] * 300 + ["c"] * 300 + ["b"] * 300 + ["a"] * 300, rows[:3])
    before = await arc.relay.count(JOBS)
    for bad in (["nope"], ["item", "-item"]):
        try:
            await arc.relay.call("admin.start_export", table="trialline", fields=["id"], format="csv", order_by=bad)
            refused = False
        except Exception as exc:
            refused = getattr(exc, "status", None) == 400
        check(f"export: the sort order {bad} is refused, and no job is made", refused and await arc.relay.count(JOBS) == before)


async def cut_short(check):
    from admin.jobs import data_import_job  # it uses arc.relay when imported, so only after arc.boot()

    save_many = arc.relay.save_many

    async def queued_import(prefix):
        """An import job no worker was told about: this process runs its first stage."""
        file = await upload(prefix, 1000)
        settings = {
            "column_mapping": {"number": "number", "customer": "customer"}, "match_on": None, "import_type": "insert",
            "on_error": "skip", "null_on_empty": False,
        }  # fmt: skip
        return await arc.relay.save(
            JOBS, {"table": "trialorder", "direction": "Import", "file": file["id"], "settings": settings, "status": "Queued"}
        )

    async def read_file(job):
        await arc.relay.run_in_transaction(lambda: data_import_job._run_import_stage(str(job["id"])))

    async def read_file_and_stop(job, error):
        batches = 0

        async def stops(table, rows, **options):
            nonlocal batches
            batches += table == "_data_import_row"
            if batches > 3:
                raise error
            return await save_many(table, rows, **options)

        arc.relay.save_many = stops
        try:
            await read_file(job)
        except type(error):
            pass
        finally:
            arc.relay.save_many = save_many

    job = await queued_import("crash-")
    await read_file_and_stop(job, Crash())
    got = await copied(job["id"])
    check("the process dies after 300 of 1000 rows", got == (300, 300), got)
    await read_file(job)
    got = (await read_job(job["id"]))["status"], await copied(job["id"])
    check("the job runs again: all 1000 rows, each once", got == ("PendingReview", (1000, 1000)), got)
    await read_file(job)
    got = await copied(job["id"])
    check("delivered once more: nothing doubled", got == (1000, 1000), got)

    job = await queued_import("badline-")
    await read_file_and_stop(job, ValueError("a bad line in the file"))
    state = await read_job(job["id"])
    check("an error while reading fails the job", state["status"] == "Failed", state)
    await arc.relay.call("admin.resume_import", job_id=str(job["id"]))
    state = await job_until(job["id"], "PendingReview", *ENDED)
    got = state["status"], await copied(job["id"]), await rows_like("badline-")
    check("Retry reads the whole file again and waits for review", got == ("PendingReview", (1000, 1000), 0), got)


async def write_stage(check):
    """The second half, writing the rows: cut short, started twice, and fed from a spreadsheet."""
    from admin.jobs import data_import_job

    save = arc.relay.save
    save_many = arc.relay.save_many

    async def ready_import(name, content, on_error="skip", content_type="text/csv"):
        file = await arc.filer.upload(content, filename=name, content_type=content_type, private=True)
        settings = {
            "column_mapping": {"number": "number", "customer": "customer"}, "match_on": None, "import_type": "insert",
            "on_error": on_error, "null_on_empty": False,
        }  # fmt: skip
        job = await save(
            JOBS, {"table": "trialorder", "direction": "Import", "file": file["id"], "settings": settings, "status": "Queued"}
        )
        await arc.relay.run_in_transaction(lambda: data_import_job._run_import_stage(str(job["id"])))
        return job

    def csv(prefix, count):
        return ("number,customer\n" + "".join(f"{prefix}{i},c\n" for i in range(count))).encode()

    async def write(job):
        await arc.relay.run_in_transaction(lambda: data_import_job._run_import_commit(str(job["id"])))

    for on_error, count in (("skip", 60), ("abort", 1100)):  # both are three batches
        for after_batches in (1, 2):
            prefix = f"die-{on_error}{after_batches}-"
            job = await ready_import("a.csv", csv(prefix, count), on_error)
            batches = 0

            async def dies(table, rows, after=after_batches, **options):
                nonlocal batches
                result = await save_many(table, rows, **options)
                batches += 1
                if table == "trialorder" and batches == after:
                    raise Crash
                return result

            arc.relay.save_many = dies
            try:
                await write(job)
            except Crash:
                pass
            finally:
                arc.relay.save_many = save_many
            written = await rows_like(prefix)
            left = (await copied(job["id"]))[0]
            check(f"import ({on_error}) dies writing batch {after_batches}: each row is written or still to do", written + left == count, (written, left))
            if on_error == "abort":
                check("and with 'stop at the first bad row' none is written", written == 0, written)
            await write(job)
            state = await read_job(job["id"])
            got = state["status"], await rows_like(prefix), state["stats"]
            check(f"run again: {count} rows, none failed", got == ("Completed", count, {"total": count, "succeeded": count, "failed": 0}), got)

    job = await ready_import("a.csv", csv("steps-", 4500), "abort")
    seen = []

    async def looks(table, rows, **options):
        if table == "trialorder":  # arc.pgdb: another connection, so only what is saved
            saved = await arc.pgdb.fetch_val("SELECT stats->>'succeeded' FROM _data_import_export_job WHERE id = $1", job["id"])
            seen.append((int(saved or 0), await rows_like("steps-")))
        return await save_many(table, rows, **options)

    arc.relay.save_many = looks
    try:
        await write(job)
    finally:
        arc.relay.save_many = save_many
    # the progress is saved every two seconds, so what is seen of it depends on the machine; never of the rows
    steps = [written for _, written in seen] == [0] * 9 and await rows_like("steps-") == 4500
    check("import (abort): others see no row before all are in", steps, seen)

    async def outcome(job):
        state = await read_job(job["id"])
        errors = await arc.pgdb.fetch("SELECT row_number, error FROM _data_import_row WHERE job = $1 AND status = 'failed' ORDER BY row_number", job["id"])
        return state, [(row["row_number"], row["error"]) for row in errors]

    # only the database knows that a number is there twice
    lines = csv("twice-", 1200).decode() + "twice-3,again\n" + "".join(f"twice-more-{i},c\n" for i in range(50))
    job = await ready_import("a.csv", lines.encode(), "abort")
    state, errors = await outcome(job)
    check("a duplicate is not known at the review", (state["status"], errors) == ("PendingReview", []), (state, errors))
    await write(job)
    state, errors = await outcome(job)
    got = state["status"], await rows_like("twice-"), [number for number, _ in errors], state["stats"]
    check("import (abort): a duplicate in row 1201 undoes all rows", got == ("Failed", 0, [1201], {"total": 1251, "succeeded": 0, "failed": 1}), got)
    check("and the job says which row and why", state["error"].startswith("Nothing was written: row 1201: ") and "number" in state["error"], state["error"])
    await arc.pgdb.execute("DELETE FROM _data_import_row WHERE job = $1 AND row_number = 1201", job["id"])
    await write(job)
    got = (await read_job(job["id"]))["status"], await rows_like("twice-")
    check("without that row all are written", got == ("Completed", 1250), got)

    for on_error, written, status in (("abort", 0, "Failed"), ("skip", 2, "CompletedWithErrors")):
        content = f"number,customer\nbad-{on_error}1,c\n,c\nbad-{on_error}2,{'x' * 90}\nbad-{on_error}3,c\n"
        job = await ready_import("a.csv", content.encode(), on_error)
        state, errors = await outcome(job)
        check(f"import ({on_error}): the review finds an empty and a too long value", [number for number, _ in errors] == [2, 3] and state["stats"]["failed"] == 2, (state, errors))
        await write(job)
        got = (await read_job(job["id"]))["status"], await rows_like(f"bad-{on_error}")
        check(f"import ({on_error}): {written} of 4 rows written", got == (status, written), got)

    async def shorter(ctx):
        if ctx.payload.get("customer"):
            ctx.payload["customer"] = ctx.payload["customer"][:10]

    arc.relay.add_hook("trialorder", "before_save", shorter)
    job = await ready_import("a.csv", f"number,customer\nhook-1,{'x' * 90}\n".encode(), "abort")
    errors = (await outcome(job))[1]
    await write(job)
    got = errors, (await read_job(job["id"]))["status"], await rows_like("hook-")
    check("a value that a hook puts right is not held against the row", got == ([], "Completed", 1), got)
    arc.relay._hooks.pop(("trialorder", "before_save"))
    arc.relay._hook_origins[:] = [one for one in arc.relay._hook_origins if one[2] is not shorter]

    from admin.jobs.data_export_job import _safe_cell

    values = ["=1+1", "'=1+1", "+491234", "'quoted'", "plain"]
    content = "number,customer\n" + "".join(f"cell-{i},{_safe_cell(value)}\n" for i, value in enumerate(values))
    await write(await ready_import("a.csv", content.encode()))
    got = [row["customer"] for row in await arc.pgdb.fetch("SELECT customer FROM trialorder WHERE number LIKE 'cell-%' ORDER BY number")]
    check("what an export marks as text comes back as it was", got == values, got)

    import importlib

    async def data_job(status, queued):
        job = await save(JOBS, {"table": "trialorder", "direction": "Export", "settings": {}, "status": status})
        if queued:
            await arc.pgdb.insert("_job_log", {
                "task_name": "x", "queue": "default", "executor": "lineup", "job_type": "Task", "status": queued,
                "payload": {"module": "x", "qualname": "x", "args": [str(job["id"])], "kwargs": {}}, "lease_expires_at": arc.tz.add(minutes=5),
            })  # fmt: skip
        return job["id"]

    ids = [await data_job("Running", "failed"), await data_job("Running", "Running"), await data_job("Queued", "Queued"), await data_job("PendingReview", None)]
    module = importlib.import_module(next(name for name in sys.modules if name.endswith("data_jobs") and "tasks" in name))
    await arc.relay.run_in_transaction(getattr(module.mark_stopped_data_jobs.original_func, lineup._ORIGINAL_FN_ATTR))
    got = [(await read_job(id))["status"] for id in ids]
    check("an export whose job was given up is marked failed, the others not", got == ["Failed", "Running", "Queued", "PendingReview"], got)
    await arc.pgdb.execute("DELETE FROM _job_log WHERE task_name = 'x'")

    job = await ready_import("a.csv", csv("both-", 300))
    await asyncio.gather(write(job), write(job))
    got = (await read_job(job["id"]))["status"], await rows_like("both-")
    check("the same job run twice side by side: each row once, none failed", got == ("Completed", 300), got)

    for function, status in (("commit_import", "PendingReview"), ("resume_import", "Failed")):
        started = []
        for _ in range(8):
            job = await save(
                JOBS,
                {"table": "trialorder", "direction": "Import", "settings": {}, "stats": {"total": 1}, "status": status},
            )

            async def click(id=str(job["id"])):
                await arc.relay.run_in_transaction(lambda: arc.relay.call(f"admin.{function}", job_id=id))

            answers = await asyncio.gather(click(), click(), return_exceptions=True)
            queued = await arc.pgdb.fetch_val("SELECT count(*) FROM _job_log WHERE payload::text LIKE $1", f"%{job['id']}%")
            started.append((queued, sorted(getattr(answer, "status", 200) for answer in answers)))
        check(f"{function} clicked twice at once: one job, one 409", started == [(1, [200, 409])] * 8, started)

    import openpyxl

    cells = {"text": "c", "whole": 7, "part": 7.5, "phone": 919876543210, "large": 123456789012.0, "yes": True, "empty": None}
    book = openpyxl.Workbook()
    book.active.append(["number", "customer"])
    for name, value in cells.items():
        book.active.append([f"xl-{name}", value])
    book.active.append([4711, "a number in the required column"])
    content = io.BytesIO()
    book.save(content)
    job = await ready_import(
        "a.xlsx", content.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    await write(job)
    got = {
        row["number"].removeprefix("xl-"): row["customer"]
        for row in await arc.pgdb.fetch("SELECT number, customer FROM trialorder WHERE number LIKE 'xl-%' OR number = '4711'")
    }
    wanted = {
        "text": "c", "whole": "7", "part": "7.5", "phone": "919876543210", "large": "123456789012", "yes": "TRUE", "empty": None,
        "4711": "a number in the required column",
    }  # fmt: skip
    check("numbers in an Excel file go into text columns as text", got == wanted, got)


async def protected(check):
    """An export shows no more than the Data Browser does."""
    await arc.relay.save("_users", {"username": "hashed", "email": "hashed@example.com", "password_hash": "$argon2id$secret", "status": "Active", "has_roles": []})
    for format in ("csv", "xlsx"):
        job = await arc.relay.call("admin.start_export", table="_users", fields=["username", "password_hash"], format=format)
        state = await job_until(job["id"], *ENDED)
        _, content = await arc.filer.read_file((await arc.relay.get("filerfile", state["file"], ["file_id"]))["file_id"])
        if format == "xlsx":
            import openpyxl

            sheet = openpyxl.load_workbook(io.BytesIO(content)).active
            rows = [list(row) for row in sheet.iter_rows(values_only=True)]
        else:
            rows = list(csv.reader(io.StringIO(content.decode())))
        check(f"a password hash is hidden in an export ({format})", ["hashed", "(hidden)"] in rows and "argon2" not in str(rows), rows)


async def main(check):
    _call_context.set(CallContext(actor="live-tests"))  # a named user: every write says who made it
    with lineup_worker():
        await imports(check)
        await imports_by_link(check)
        await exports(check)
        await exports_in_order(check)
        await protected(check)
        await cut_short(check)
    await write_stage(check)


run_checks(main)
