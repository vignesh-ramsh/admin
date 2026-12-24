"""Import and export as a named user, with a real worker; and an import whose reading of the file is cut short."""

import arc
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
    """A file of `count` rows. Row `too_long` does not fit its column, which only the write to the table finds out."""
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
        check(f"import ({on_error}): read, waits for review", state["status"] == "PendingReview", state)
        progress = set()

        async def watch(job=job, progress=progress):
            state = await read_job(job["id"])
            progress.add(str(state["stats"]))
            return state

        await arc.relay.call("admin.commit_import", job_id=str(job["id"]))
        state = await until(watch, lambda state: state["status"] in ENDED, 40)
        got = state["status"], await rows_like(f"{on_error}-"), (await copied(job["id"]))[0]
        check(f"import ({on_error}): {written} rows in, {kept} kept as failed", got == (status, written, kept), (got, state))
        check(f"import ({on_error}): progress can be seen while it runs", len(progress) > 2, progress)


async def exports(check):
    job = await arc.relay.call("admin.start_export", table="trialorder", fields=["number"], format="csv")
    state = await job_until(job["id"], "Completed", "Failed")
    check("export: finished, with its file", state["status"] == "Completed" and state["file"], state)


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


async def main(check):
    _call_context.set(CallContext(actor="live-tests"))  # a named user: every write says who made it
    with lineup_worker():
        await imports(check)
        await exports(check)
        await cut_short(check)


run_checks(main)
