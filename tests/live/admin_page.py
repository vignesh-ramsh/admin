"""What a signed-in Superuser does on the admin page, through the gateway."""

import asyncio
import secrets

import arc
from arc.testing import http_client, run_checks


async def superusers(check):
    """Two Superusers take each other's rights away at the same moment: one of them must stay."""

    async def change(function, **arguments):
        await arc.relay.run_in_transaction(lambda: arc.relay.call(f"admin.{function}", **arguments))

    for function, argument in (("set_status", {"status": "Inactive"}), ("remove_role", {"role": "Superuser"})):
        left = []
        for i in range(8):
            await arc.pgdb.execute("UPDATE _users SET status = 'Inactive'")
            names = [f"{function}-{i}-{name}" for name in "ab"]
            for name in names:
                await arc.relay.save("_users", {"username": name, "email": f"{name}@example.com", "password_hash": "x", "status": "Active", "has_roles": ["Superuser"]})
            await asyncio.gather(*(change(function, username=name, **argument) for name in names), return_exceptions=True)
            left.append(await arc.pgdb.fetch_val("SELECT count(*) FROM _users WHERE status = 'Active' AND has_roles ? 'Superuser'"))
        check(f"{function}: two Superusers against each other, one is left", left == [1] * 8, left)


async def main(check):
    password = "Corr3ct-horse-" + secrets.token_hex(6)
    if not await arc.relay.exists("_roles", {"name": "Superuser"}):
        await arc.relay.save("_roles", {"name": "Superuser"})
    await arc.relay.save(
        "_users",
        {"username": "boss", "email": "boss@example.com", "password_hash": await arc.authn.hash_password(password), "status": "Active", "has_roles": ["Superuser"]},
    )
    async with http_client() as client:
        await client.post("/login", json={"email": "boss@example.com", "password": password})
        headers = {"arc-csrf-token": client.cookies.get("csrf_token") or ""}

        async def call(function, **body):
            return await client.post(f"/api/v1/admin.{function}", json=body, headers=headers)

        await call("create_role", name="Trial")
        user = await arc.relay.save("_users", {"username": "member", "email": "member@example.com", "password_hash": "x", "has_roles": ["Trial"]})
        response = await call("delete_role", name="Trial")
        roles = (await arc.relay.get("_users", user["id"], ["has_roles"]))["has_roles"]
        check("deleting a role takes it from its users", response.status_code == 200 and roles == [], (response.text, roles))

        response = await call("start_export", table="trialorder", fields=["number"], format="csv")
        queued = await arc.pgdb.fetch_val("SELECT count(*) FROM _job_log WHERE payload::text LIKE $1", f"%{response.json().get('id')}%")
        check("an export is saved with the job that makes it", (response.status_code, queued) == (200, 1), (response.text, queued))

        async def ran(status):
            await arc.relay.save("_job_log", {"task_name": "trial.nightly", "queue": "default", "executor": "lineup", "job_type": "Scheduler", "status": status, "finished_at": arc.tz.utcnow()})

        got = [(await call("run_failed_job", task_name="trial.nightly")).status_code]
        await ran("success")
        got.append((await call("run_failed_job", task_name="trial.nightly")).status_code)
        await ran("failed")
        got += sorted(r.status_code for r in await asyncio.gather(*(call("run_failed_job", task_name="trial.nightly") for _ in range(3))))
        got.append((await call("run_failed_job", task_name="trial.jobs.two")).status_code)
        check("a scheduled job can be started only after it failed, and once", got == [409, 409, 200, 409, 409, 404], got)
        queued = await arc.pgdb.fetch("SELECT status, triggered_by FROM _job_log WHERE task_name = 'trial.nightly' AND job_type = 'Task'")
        check("that run is recorded, with who started it", len(queued) == 1 and queued[0]["triggered_by"] == "boss", queued)

        response = await call("clear_sessions", all_users=True)
        left = await arc.pgdb.fetch_val('SELECT count(*) FROM "_sessions" WHERE revoked_at IS NULL')
        check("signing everyone out leaves no session", (response.status_code, left) == (200, 0), (response.text, left))
    await superusers(check)


run_checks(main)
