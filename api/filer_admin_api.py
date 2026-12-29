"""Admin's File Manager surface — a curated view onto `arc.filer`'s own
FilerFile rows and the `filer_*` keys in arc.settings.

Deliberately NOT built on top of the generic Settings page
(settings_api.py's list_settings()/set_setting()): those show every
`filer_*` key as a flat, untyped string, and — a real gap, not just a UX
one — a plain (non-secret) key that's been `declare()`d but never
`set()` doesn't appear in list_settings() at all (arc.settings.declare()
is a no-op for a non-secret key; see arc/arc/settings.py). File Manager
needs the full, typed list of known filer_* keys whether or not each one
has a value yet, so this module owns a small, explicit registry instead
— the same self-contained-thin-wrapper posture settings_api.py itself
already takes, just scoped to filer's own keys and shaped for a real
form (bool -> checkbox, int -> number input, ...) rather than generic
key/value/secret CRUD.

Secrets (the keys a storage uses to reach S3 or Crate are named on the Storage page, not here) are
secrets, and secrets are not handled by the admin console at all (see
settings_api.py): they are neither listed here, not even as "configured", nor
written here. They are set with `arc settings set <key> <value> --secret` and
read with `arc settings list --secrets` / `arc settings get <key> --reveal`.
A write that names one is refused with 403, not ignored, so a client that
believes it saved a credential is told it did not.
"""

import arc

from admin._pagination import all_of, cursor_page

# key -> kind. Single source of truth for both what list_filer_settings()
# reads and what set_filer_settings() is allowed to write — a key absent
# from this dict is never touched in either direction, so this is NOT a
# passthrough to arbitrary arc.settings keys. No secret is in it (see the
# module docstring). kind drives the frontend's form control: "bool" ->
# checkbox, "int" -> number input, "select:a,b" -> dropdown, "text" ->
# text input.
_FILER_SETTINGS: dict[str, str] = {
    "filer_scan_public": "bool",
    "filer_scan_private": "bool",
    "filer_allow_public_uploads": "bool",  # off = every upload must be private, nobody may upload a public file
    "filer_clamav_socket": "text",
    "filer_max_upload_bytes": "int",
    "filer_allowed_content_types": "text",
    "filer_verify_content_type": "bool",  # on = an upload's first bytes must match the type it declares
    "filer_purge_after_days": "int",
    "filer_default_link_ttl_seconds": "int",
    "filer_default_storage": "text",  # the TITLE of a storage (see filer_storage_admin_api)
    "filer_local_root": "text",
    "filer_max_request_body_bytes": "int",
    "filer_max_upload_request_bytes": "int",
    # uploads: how a file is received, and what the scanner may be sent
    "filer_streaming_uploads": "bool",
    "filer_max_concurrent_uploads": "int",
    "filer_upload_max_seconds": "int",
    "filer_spool_dir": "text",  # operator-only: shown, changed on the server
    "filer_spool_min_free_mb": "int",
    "filer_upload_stale_minutes": "int",
    "filer_scan_max_bytes": "int",
    "filer_scan_timeout_seconds": "int",
    # tuning defaults for every S3 storage (each storage names its own bucket, address and secrets on the Storage page)
    "filer_s3_addressing_style": "select:auto,path,virtual",
    "filer_s3_checksum_mode": "select:auto,when_supported,when_required",
    "filer_s3_send_acl": "bool",
    "filer_s3_server_side_encryption": "text",
    "filer_s3_sse_kms_key_id": "text",
    "filer_s3_part_size_mb": "int",
    "filer_s3_upload_concurrency": "int",
    "filer_s3_connect_timeout_seconds": "int",
    "filer_s3_read_timeout_seconds": "int",
    "filer_s3_max_attempts": "int",
}


# Secrets. Not in _FILER_SETTINGS and never handled here: a write that names one is refused (see
# set_filer_settings). Named explicitly, besides the kernel's own is_secret() check, so the refusal holds even
# when the filer plugin is not loaded and has not declared them.
_FILER_SECRET_KEYS: tuple[str, ...] = ()  # no filer setting is a secret any more; arc.settings.is_secret() covers the rest


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_filer_settings() -> list[dict]:
    """One row per known filer_* setting, whether or not it has a value yet. Never a secret (the S3 credentials
    are not listed, not even as "configured")."""
    from filer import content_types

    rows = []
    for key, kind in _FILER_SETTINGS.items():
        value = arc.settings.get(key)
        rows.append(
            {
                "key": key,
                "kind": kind,
                "value": value,
                "is_set": value is not None,
                # an allowed-types list that was never set means "the default list", which the form must show
                "default": content_types.DEFAULT_ALLOWED_CONTENT_TYPES if key == "filer_allowed_content_types" else None,
                # operator-only keys (filer_local_root) show here but can only be changed on the server
                "read_only": arc.settings.is_operator_only(key),
            }
        )
    return rows


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def set_filer_settings(values: dict) -> dict:
    """Only keys already known to `_FILER_SETTINGS` are ever written — an
    unrecognized key in `values` is silently ignored, not an error (the
    form only ever sends known keys; a stray extra key here is far more
    likely a stale client than something to fail loudly over). A blank
    value clears a plain key, same as arc.settings.set()'s own normal
    behavior.

    The one exception to "unknown is ignored" is a secret (the S3
    credentials, or any key the kernel knows as a secret): a request that
    tries to give one a value is refused with 403 `secret_cli_only` and
    nothing in it is written, because the admin console does not handle
    secrets at all (`arc settings set <key> <value> --secret` does). A
    blank value for one is a no-op, as it always was."""
    # Checked for the whole request before anything is written, so a refused key cannot leave the
    # others half-applied. Sending an operator-only key back with the value it already has is fine
    # (a form that submits every field); changing it is not.
    for key, raw in (values or {}).items():
        if raw is None or not str(raw).strip():
            continue
        if key in _FILER_SECRET_KEYS or arc.settings.is_secret(key):
            arc.relay.throw(
                f"'{key}' is a secret. Secrets are managed from the command line only: "
                f"`arc settings set {key} <value> --secret`.",
                status=403,
                code="secret_cli_only",
            )
    for key, raw in (values or {}).items():
        if key in _FILER_SETTINGS and raw is not None and arc.settings.is_operator_only(key):
            if str(raw).strip() != str(arc.settings.get(key) or ""):
                arc.relay.throw(
                    f"'{key}' can only be changed on the server, with `arc settings set {key} <value>`.",
                    status=403,
                    code="operator_only",
                )

    updated = []
    for key, raw in (values or {}).items():
        kind = _FILER_SETTINGS.get(key)
        if kind is None or raw is None:
            continue
        if arc.settings.is_operator_only(key):
            continue  # unchanged (checked above)
        if kind == "bool":
            value = (
                "true"
                if (raw is True or str(raw).strip().lower() in ("1", "true", "yes", "on"))
                else "false"
            )
        else:
            value = str(raw).strip()
        # the signed-in user's username, so the store says who changed it (and `updated_at` says when)
        arc.settings.set(key, value, updated_by=arc.relay.actor())
        updated.append(key)
    return {"updated": updated}


def _as_bool(value) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() not in ("false", "0", "no", "")


def _escape_like(value: str) -> str:
    """Same escaping the Query Engine's own `contains` operator does
    (relay/query.py's _escape_like) — a search value that happens to
    contain a literal '%'/'_' shouldn't silently become a wildcard.
    Not imported from relay.query since it's two lines and internal
    (leading underscore) — same "not worth a shared symbol" call the
    rest of this codebase already makes for things this small."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# What a file's content type says it is, for the type pills. One definition, used by the list and the counts.
_IMAGE_SQL = "content_type ILIKE 'image/%'"
_SHEET_SQL = "(content_type ILIKE '%sheet%' OR content_type ILIKE '%excel%' OR content_type ILIKE '%csv%')"
_KIND_WHERE = {
    "image": _IMAGE_SQL,
    "sheet": f"(NOT {_IMAGE_SQL} AND {_SHEET_SQL})",
    "doc": f"(NOT {_IMAGE_SQL} AND NOT {_SHEET_SQL})",
}
_KIND_CASE = f"CASE WHEN {_IMAGE_SQL} THEN 'image' WHEN {_SHEET_SQL} THEN 'sheet' ELSE 'doc' END"


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def list_filer_files(
    status: str | None = None,
    storage: str | None = None,
    private: bool | str | None = None,
    q: str | None = None,
    kind: str | None = None,
    hide_deleted: bool | str = False,
    with_urls: bool | str = True,
    after: str | None = None,
    limit: int | str = 50,
) -> dict:
    """Cursor-paginated — {rows, next_cursor, total}, newest first. Superuser already sees the raw row
    via the generic Data Browser (table="filerfile"); this is the same data, purpose-shaped for a file list.

    `status`/`storage`/`private` are plain equality filters (the Query Engine's own `filters` dict, via
    admin._pagination.cursor_page). `kind` is `image`, `doc` or `sheet`, by content type. `hide_deleted` leaves out
    files marked deleted (unless `status` asks for them). `q` matches the file name, its folder or who uploaded it:
    the Query Engine's `filters` dict is AND-only across columns with no OR between two different fields, so those
    conditions go through cursor_page's extra_where raw-SQL hook instead (arc.MD §3.4), still fully parameterized.

    `with_urls` (default true, which is what the classic console relies on) adds a ready-to-use `url` to every row:
    signed if private, plain if public, null if the file can't be served. A list that only shows icons passes false
    and asks for one file's link when it is needed (`get_filer_file_url`), so a page of files signs nothing."""
    filters: dict = {}
    if status:
        filters["status"] = status
    if storage:
        filters["storage"] = storage
    if private is not None and private != "":
        filters["private"] = _as_bool(private)

    parts: list[tuple[str, list]] = []
    if q:
        parts.append(
            (
                "(original_filename ILIKE $1 ESCAPE '\\' OR path ILIKE $1 ESCAPE '\\' OR created_by ILIKE $1 ESCAPE '\\')",
                [f"%{_escape_like(q)}%"],
            )
        )
    if kind:
        if kind not in _KIND_WHERE:
            arc.relay.throw(f"Kind must be one of {', '.join(_KIND_WHERE)}.", code="invalid_kind")
        parts.append((_KIND_WHERE[kind], []))
    if _as_bool(hide_deleted) and not status:
        parts.append(("status <> 'deleted'", []))
    extra_where, extra_params = all_of(*parts)

    # limit arrives as a plain query-string string when this is called via
    # GET (relay's kwarg merging never coerces beyond that — the same
    # documented limitation file_upload's `private` and filer's own
    # `serve_file`'s `exp` already had to work around) — asyncpg rejects a
    # numeric STRING outright rather than silently accepting it.
    rows, next_cursor, total = await cursor_page(
        "filerfile",
        arc.pgdb.schema("filerfile"),
        fields=arc.relay.all_columns("filerfile"),
        filters=filters or None,
        order_by=("created_at", True),
        after=after,
        limit=int(limit),
        extra_where=extra_where,
        extra_params=extra_params,
    )
    if not _as_bool(with_urls):
        return {"rows": rows, "next_cursor": next_cursor, "total": total}
    out = []
    for row in rows:
        url = (
            await arc.filer.sign_url(row["file_id"])
            if row["status"] in ("clean", "skipped")
            else None
        )
        out.append({**row, "url": url})
    return {"rows": out, "next_cursor": next_cursor, "total": total}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def count_filer_files() -> dict:
    """What the file list's pills and the sidebar badge show: `by_status` (every status, deleted included),
    `by_kind` (image / doc / sheet, files not deleted) and the `files` and `bytes` held (not deleted)."""
    rows = await arc.relay.sql(
        f'SELECT status, {_KIND_CASE} AS kind, COUNT(*) AS n, COALESCE(SUM(size_bytes), 0) AS bytes FROM "filerfile" GROUP BY 1, 2'
    )
    by_status: dict[str, int] = {}
    by_kind = {"image": 0, "doc": 0, "sheet": 0}
    files = held = 0
    for r in rows:
        n = int(r["n"])
        by_status[r["status"]] = by_status.get(r["status"], 0) + n
        if r["status"] != "deleted":
            by_kind[r["kind"]] += n
            files += n
            held += int(r["bytes"])
    return {"by_status": by_status, "by_kind": by_kind, "files": files, "bytes": held}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_filer_file_url(file_id: str) -> dict:
    """The link to open one file, made when it is asked for: `url` (signed if the file is private, the plain
    permanent link if it is public), `private`, and `expires_in` in seconds (null for a public file). 404 for an
    unknown file; 409 while it can't be served (still being scanned, infected, or deleted)."""
    row = await arc.relay.get("filerfile", {"file_id": file_id}, ["file_id", "status", "private"])
    if row is None:
        arc.relay.throw("There is no such file.", status=404, code="not_found")
    if row["status"] not in ("clean", "skipped"):
        why = {
            "pending": "It is still being scanned.",
            "infected": "The scanner found a virus, so its content was deleted.",
            "deleted": "It was deleted.",
        }.get(row["status"], "It is not ready yet.")
        arc.relay.throw(f"This file can't be opened. {why}.", status=409, code="not_servable")
    url = await arc.filer.sign_url(file_id)
    return {
        "url": url,
        "private": bool(row["private"]),
        "expires_in": arc.filer.default_link_ttl_seconds() if row["private"] else None,
    }


MAX_USAGE = 20


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_filer_file_usage(file_id: str) -> dict:
    """The rows whose FILE or MULTIFILE field points at this file: `{rows: [{table, field, id}], more}` (at most
    20; `more` when there are others). Deleting a file that is used leaves those rows with a missing file. Looks
    only at tables that have been migrated; one query covers every such field."""
    migrated = {r["table"] for r in await arc.relay.sql('SELECT DISTINCT "table" FROM "_field_registry"')}
    selects: list[str] = []
    for schema in arc.pgdb.schemas():
        if schema.table not in migrated:
            continue
        for field in schema.fields:
            if field.type == "FILE":
                test = f'"{field.name}" = $1::text'
            elif field.type == "MULTIFILE":
                test = f'"{field.name}" @> jsonb_build_array(jsonb_build_object(\'fileid\', $1::text))'
            else:
                continue
            # names come from registered schema files, never from the request
            selects.append(f"SELECT '{schema.table}' AS \"table\", '{field.name}' AS field, id::text AS id FROM \"{schema.table}\" WHERE {test}")
    if not selects:
        return {"rows": [], "more": False}
    rows = await arc.relay.sql(
        " UNION ALL ".join(selects) + f" LIMIT {MAX_USAGE + 1}",
        file_id,
    )
    return {"rows": [dict(r) for r in rows[:MAX_USAGE]], "more": len(rows) > MAX_USAGE}


@arc.relay.whitelist(methods=["POST"], roles=["Superuser"])
async def delete_filer_file(file_id: str) -> dict:
    """Thin wrapper over arc.filer.delete() — Superuser IS the
    authorization here (filer itself performs none of its own, docs §8),
    so no owner check is needed beyond the role gate already on this
    function. Queues for the normal 30-day purge grace window, same as
    any other deletion path — never an immediate hard delete."""
    await arc.filer.delete(file_id)
    return {"ok": True}


@arc.relay.whitelist(methods=["GET", "QUERY", "POST"], roles=["Superuser"])
async def get_filer_antivirus_status() -> dict:
    return await arc.filer.antivirus_status()
