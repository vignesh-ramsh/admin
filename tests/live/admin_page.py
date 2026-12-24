"""What a signed-in Superuser does on the admin page, through the gateway."""

import secrets

import arc
from arc.testing import http_client, run_checks


async def main(check):
    password = "Corr3ct-horse-" + secrets.token_hex(6)
    if not await arc.relay.exists("_roles", {"name": "Superuser"}):
        await arc.relay.save("_roles", {"name": "Superuser"})
    await arc.relay.save(
        "_users",
        {"email": "boss@example.com", "password_hash": await arc.authn.hash_password(password), "status": "Active", "has_roles": ["Superuser"]},
    )
    async with http_client() as client:
        await client.post("/login", json={"email": "boss@example.com", "password": password})
        headers = {"arc-csrf-token": client.cookies.get("csrf_token") or ""}

        async def call(function, **body):
            return await client.post(f"/api/v1/admin.{function}", json=body, headers=headers)

        await call("create_role", name="Trial")
        user = await arc.relay.save("_users", {"email": "member@example.com", "password_hash": "x", "has_roles": ["Trial"]})
        response = await call("delete_role", name="Trial")
        roles = (await arc.relay.get("_users", user["id"], ["has_roles"]))["has_roles"]
        check("deleting a role takes it from its users", response.status_code == 200 and roles == [], (response.text, roles))

        response = await call("start_export", table="trialorder", fields=["number"], format="csv")
        queued = await arc.pgdb.fetch_val("SELECT count(*) FROM _job_log WHERE payload::text LIKE $1", f"%{response.json().get('id')}%")
        check("an export is saved with the job that makes it", (response.status_code, queued) == (200, 1), (response.text, queued))

        response = await call("clear_sessions", all_users=True)
        left = await arc.pgdb.fetch_val('SELECT count(*) FROM "_sessions" WHERE revoked_at IS NULL')
        check("signing everyone out leaves no session", (response.status_code, left) == (200, 0), (response.text, left))


run_checks(main)
