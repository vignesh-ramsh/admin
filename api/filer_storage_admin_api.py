"""admin/api/filer_storage_admin_api.py - the named storages of the file manager.

Several S3 buckets and Crate vaults, each called by its title (`contracts-vault`, `launch-videos-bucket`), managed
one by one. The rules, kept by the `FilerStorage` hooks (so they hold for every writer, not only this page):

  * a title is chosen once and never changes: files record it. The type can't change either;
  * secrets are not handled here. A storage names the SECRET SETTINGS it uses (`key_id_ref`, `secret_ref`); the
    values are set on the server with `arc settings set <name> <value> --secret`, and ARC reads them when it
    connects. `list_filer_storages` returns the NAMES of the secrets that exist, never a value;
  * a storage that files still use can't be deleted.

`local` is built in and has no row.
"""

from __future__ import annotations

import arc
from admin._security import by_of


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_filer_storages() -> dict:
    """Every storage with the files and bytes it holds, the names of the secret settings a storage can use, and the
    title of the default storage (`filer_default_storage`)."""
    from filer import storages

    return {
        "storages": await storages.list_storages(),
        "secret_keys": storages.secret_key_names(),
        "default": arc.settings.get("filer_default_storage"),
    }


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def save_filer_storage(values: dict, identity=None) -> dict:
    """Create a storage, or change the one with this `title`. `values` may hold: `title`, `kind` (`s3` or `crate`),
    `endpoint`, `bucket`, `region`, `key_id_ref`, `secret_ref`, `redirect_always`, `redirect_over_mb`,
    `uploads_enabled`, `options`. Everything else is ignored. The title and the kind are fixed once it exists."""
    title = str((values or {}).get("title") or "").strip()
    if not title:
        arc.relay.throw("A storage needs a title.", code="invalid_storage")
    existing = await arc.relay.get("filerstorage", {"title": title}, ["id"])
    payload = {k: v for k, v in values.items() if k not in ("id",)}
    if existing is not None:
        payload["id"] = existing["id"]
    # once committed, hooks/FilerStorage.py reads the storages again here and tells the other processes
    row = await arc.relay.save("filerstorage", payload, by=by_of(identity))
    return {"title": row["title"], "created": existing is None}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def delete_filer_storage(title: str, identity=None) -> dict:
    """Delete the storage called `title`. Refused while any file (even one marked deleted, not yet purged) is in it,
    and for `local`. Stop its uploads (`uploads_enabled` off) to retire one that still has files."""
    from filer import storages

    if title == storages.LOCAL:
        arc.relay.throw("'local' is built in and can't be deleted.", code="storage_built_in")
    row = await arc.relay.get("filerstorage", {"title": title}, ["id"])
    if row is None:
        arc.relay.throw(f"There is no saved storage '{title}'.", status=404, code="storage_not_found")
    await arc.relay.delete("filerstorage", row["id"], by=by_of(identity))  # the hook reads the storages again
    return {"deleted": title}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def test_filer_storage(title: str) -> dict:
    """Is the storage reachable with its credentials? Reads only: nothing is written to it. Returns `ok`, a
    sentence in `detail`, and the time in `ms`."""
    from filer import storages

    try:
        storage = await storages.provider(title)
    except storages.UnknownStorage:
        arc.relay.throw(f"There is no storage '{title}'.", status=404, code="storage_not_found")
    return await storage.check()


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_default_filer_storage(title: str) -> dict:
    """Make `title` the storage new uploads go to when the caller names none. It must exist and take uploads."""
    from filer import storages

    await storages.upload_target(title)  # refuses an unknown one, or one with uploads stopped
    arc.settings.set("filer_default_storage", title, updated_by=arc.relay.context().user)
    return {"default": title}
