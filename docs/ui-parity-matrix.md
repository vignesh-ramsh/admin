# New Admin UI — parity matrix

What each page of the redesigned UI (`admin/ui`, served at `/admin`) needs from the backend, and what is missing.
Compared against the `@arc.relay.whitelist` functions in `api/` and the plugin schemas as of this commit.

**Status**
- **Done**: runs on the real API (committed).
- **Ready**: every action the page offers already has an endpoint; only the UI port remains.
- **Partial**: some actions have no endpoint. Each gap is listed with a recommendation.
- **Decide**: nothing blocks it, but the prototype promises something the platform does not do. Cut it, or fund the backend work.

Gap kinds: **API** = new or changed endpoint, **PLUGIN** = change in another plugin, **CUT** = drop the feature from the UI.

| Page | Status | Gaps |
|---|---|---|
| Data Browser | Done | G1 |
| Schema Builder | Done | G2–G4 |
| Import / Export | Done | G5–G6 |
| Trash | Done | G7–G8 |
| Health | Backend done | G9–G10 |
| Users | Done | G11–G12 |
| Roles | Done | G13–G14 |
| Sessions | Done | G15–G16 |
| Access keys | Done | G17–G18 |
| Jobs | Done | G19 cut, G20 built |
| Files | Done | G21–G22 cut, G23 built |
| Settings | Done | G24 cut, G25 built |
| Events | Done | none |

---

## Data Browser — Done
Rows, filters, search, sort, saved views, row pop-up, bulk edit/delete, import, export, undo via Trash.

- **G1 · Undo of a delete is best-effort.** `delete_row` does not return the `_trash` ids, so Undo lists the newest Trash entries of that table and restores those whose snapshot id matches. Works unless someone else deletes in the same table in the same seconds. *Fix (small, API):* have `delete_row`/`delete_rows` return the trash ids. *Otherwise:* leave as is.

## Schema Builder — Partial
Backed: list/get/save/delete schema and patch files, rename, `preview_migration_plan`, `apply_schema_file`/`apply_patch_file`, `get_migrate_command`, `preview_schema_impact` (row-level impact, added in this work).

- **G2 · Undo/redo, quick-add by example, "copy JSON", field duplicate.** Pure client features; nothing needed.
- **G3 · Validation.** The prototype validates in the browser (names, options, references). The server validates again on save. Keep both; the browser rules are a convenience. No gap, but the two rule sets must not drift: *recommendation:* port the browser rules from the real `schema_api` checks, not the mock.
- **G4 · "I have a recent backup" gate before a destructive apply.** The server's `apply_*` takes `confirm`. That is the gate. *CUT:* the backup checkbox is a UI nicety with no server meaning; keep it as a confirmation step only.

## Import / Export — Partial
Backed: `list_data_jobs`, `get_data_job`, `start_import`, `commit_import`, `resume_import`, `replace_import_file`, `list_import_row_errors`, `start_export`, `prune_data_import_export_log`.

- **G5 · "Run again".** No endpoint, but it is `start_export`/`start_import` with the stored `settings`. *UI only.*
- **G6 · "Copy as CSV" of failed rows.** Row errors come from `list_import_row_errors` (paged). *UI only.*

## Trash — Partial
Backed: `list_trash_tables`, `list_trash_rows`, `get_trash_row`, `restore_trash_row`.

- **G7 · "Delete forever".** No purge endpoint. *API:* `purge_trash_row(trash_id)` (Superuser, POST). *Or CUT:* retention already purges.
- **G8 · Restore pre-checks and "Restore both".** The prototype warns before restoring a row whose unique value or reference is taken. The server only refuses an id conflict (`restore_conflict`) and surfaces the database error otherwise. *API (small):* `check_trash_restore(trash_id)` returning unique/reference problems. *Or CUT:* show the server's error after the attempt; drop "Restore both".
- List rows carry no row preview (`list_trash_rows` returns id/table/deleted_by/deleted_at); a label needs `get_trash_row` per row. *API:* include a short `label` in the list.

## Health — Decide
Backed: `admin_health` is a passthrough of `arc.health.check()`, whose shape each plugin decides.

- **G9 · No common shape.** The page needs `summary`, `checks[]`, `metrics[]` per plugin. *Recommendation (API):* an admin-side normalizer that maps whatever a plugin's `health()` returns onto `{status, summary, checks, metrics}` (unknown shapes become one check), so nothing breaks while plugins adopt the richer form.
- **G10 · "System" view** (database, queue lag, disk, version). Nothing provides it. *API:* a `system_status` endpoint. *Or CUT:* start with per-plugin cards only.
- "Check now" is just a refetch.

## Users — Partial
Backed: `list_users` (role, q, paged), `create_user`, `update_profile`, `set_status` (with `locked_until`), `add_role`, `remove_role`, `set_password`, `list_sessions`, `clear_sessions`, `list_access_keys`. Each names the user by `username` or `email`, exactly one.

- **G11 · Max sessions cannot be edited.** `create_user` takes it, `update_profile` does not. *API (small):* add `max_sessions` to `update_profile`.
- **G12 · "Unlock now".** Works through `set_status(status, locked_until=None)`; verify it also resets `failed_login_count`. *PLUGIN (authn) if not.*

## Roles — Partial
Backed: `list_roles`, `create_role`, `update_role` (description only), `delete_role`, `count_users_by_role`, `list_users(role=)`, `add_role`, `remove_role`.

- **G13 · "No key is scoped to it".** Access keys store `scopes` as a JSON array; `list_access_keys` has no scope filter and no per-role count. *API:* `count_keys_by_scope()` next to `count_users_by_role`.
- **G14 · Rename.** Not offered by the API (a role name is referenced by users and keys). The prototype does not offer it either. No gap.

## Sessions — Partial
Backed: `list_sessions` (username or email, q), `revoke_session`, `clear_sessions`, `prune_sessions`. Session rows have `ip_address`, `user_agent`, `last_seen_at`, `expires_at`, `revoked_at`, `session_type`.

- **G15 · State filter (active / expired / revoked) and "Online now".** `list_sessions` has no state filter. "Online" is derivable from `last_seen_at`. *API (small):* `state` filter on `list_sessions`.
- **G16 · "Client" (browser/OS) and "Group by user".** Parse `user_agent` in the browser; group in the UI. *UI only.*

## Access keys — Partial
Backed: `list_access_keys`, `create_access_key` (scopes, label, `expires_in_days`), `revoke_access_key`, `clear_access_keys`, `prune_access_keys`.

- **G17 · Rotate.** No endpoint; it is `create_access_key` with the same scopes and label, then `revoke_access_key` on the old prefix. Not atomic. *UI only,* or *API:* `rotate_access_key`.
- **G18 · Status filter and "last used" ordering.** No status or order options on `list_access_keys`. *API (small):* `state` filter.

## Jobs — Done
Backed: `list_scheduled_jobs` (cron entries plus recent runs), `get_job_stats`, `list_job_log` (status, job_type, executor, task_name, queue, claimed_by, free text), `get_job_run`.

- **G19 · "Run now" / "Run a task".** No endpoint enqueues a task. *API:* `run_task(task_name)` (needs lineup to expose enqueue-by-name). *Or CUT.*
- **G20 · Filters by queue and worker, and free text on the log.** `list_job_log` has no `queue`/`claimed_by`/text filter. *API (small).* The "Next runs" cron helper is client-side.

## Files — Done
Backed: `list_filer_files`, `count_filer_files`, `get_filer_file_url`, `get_filer_file_usage`, `delete_filer_file`, `/files/upload`, `list_filer_settings`/`set_filer_settings`, `get_filer_antivirus_status`, storages (`list`/`save`/`delete`/`test`/`set_default`).

- **G21 · Rescan ("Scan again", "Check again").** No endpoint. *PLUGIN (filer):* `rescan_file`. *Or CUT.*
- **G22 · Edit a file (rename, move folder, flip private/public).** No endpoint. *PLUGIN (filer).* *Or CUT:* upload and delete only.
- **G23 · Scan status filter.** `list_filer_files` filters by status/storage/private/q, not scan result. *API (small).*

## Settings — Done
Backed: `list_settings` (value, type, default, description, who edited the description), `set_setting`, `clear_setting`, `set_setting_description`, `reset_setting_description`. Secrets are never listed.

- **G24 · "Why it's set" (who set the value, when).** `list_settings` reports who edited the *description*, not who set the *value*. *PLUGIN/kernel:* `arc.settings` would have to record value history. *Or CUT:* show the description editor only.
- **G25 · Groups.** Not provided; derive from the key prefix (`authn_`, `filer_`). *UI only.*
- Theme studio and "Your appearance" are local to the browser (and `_users.theme` for sign-in). No gap.

---

## Decisions needed
1. **Cut now, build later?** Items I recommend cutting from the first release: G7 (Delete forever), G8 (restore pre-checks), G19 (Run now), G21–G22 (file rescan/edit), G24 (who set the value). Everything else is a small API addition.
2. **Small API additions I can make in one pass** (all Superuser, list-style, tested like `views_api`): G1, G11, G13, G15, G18, G20, G23, G8's `label`.
3. **Health:** per-plugin cards with the normalizer (G9) now; the system view (G10) after.

---

## Decisions taken (2026-12-07)
- **Cut from the first release:** G7, G8 (pre-checks and "Restore both"), G19, G21, G22, G24. Each page drops those controls (rather than stubbing them) when it is ported from the sample data; Every page has since been ported.
- **Built:** G1 (`trash_ids` on every delete), G8's `label`, G11 (`max_sessions` on `update_profile`), G12 (nothing needed: `set_status(Active)` already resets `failed_login_count` and `locked_until`), G13 (`count_keys_by_scope`), G15 (`state` on `list_sessions`, plus `user_agent` in the rows), G18 (`state` on `list_access_keys`), G20 (`queue`, `claimed_by`, `q` on `list_job_log`).
- **G23 needed nothing:** `filerfile.status` already is the scan result (`pending`, `clean`, `infected`, `skipped`), and `list_filer_files` filters on it.
- **Schema Builder ported:** it reads `list_schema_workspace`, previews the plan with `preview_schema_plan` and the row-level impact with `preview_schema_impact`, and applies with `apply_schema_file` / `apply_patch_file` (`confirm`). Things to know:
  - Save writes the file only; the database changes on apply.
  - Deleting a schema file leaves the table in the database until `arc pgdb migrate --allow-drops` (the rows are copied to Trash first).
  - Rename is blocked while the draft is unsaved, the table is not migrated, anything references it, or a patch is filed under it.
  - A patch's impact is judged only on the fields that patch touches (`patch_removed` on `preview_schema_impact`).
  - The backup checkbox (G4) stays as a confirmation step in the dialog; destructive operations also need the table name typed.
- **Import / Export ported:** the page reads `list_data_jobs` (newest first, `status` may be several values, `q` searches table and person, rows carry `file_name`) and `count_data_jobs_by_status` (filter pills and the sidebar badge). The sheet runs the whole import lifecycle the server has: an import stops at *Needs review* (read and checked, nothing written) and is committed with `commit_import`, its file swapped with `replace_import_file`, or, once finished with errors, retried with `resume_import`. A completed export downloads through the signed link `get_data_job` computes, and waits while filer's scan is pending. G5 (Run again) is `start_export` with the stored settings; G6 (Copy as CSV) reads `list_import_row_errors` page by page. Jobs are polled every 4 s while one is queued or running.
- **Trash ported:** the page reads `list_trash_rows` (search over the table, the IDs, who deleted it and when, newest first, plus `retention_days`) and `list_trash_tables` (the table choice in the Filter popover). The page is a table (id, table, drop_type, deleted_by, deleted_at) with search plus a Filter popover (table, drop type, deleted-between dates). It lists every drop type: only a Row is restored from the page; a dropped column's values (first 100 of an entry, trimmed server-side) and a dropped table's rows are read-only, with the `arc pgdb trash recover <id>` command shown instead. The retention is relay's `trash_retention_days` setting (90 by default; 0 keeps everything), not the 30 days the sample page showed, and relay's maintenance job does the purging; the "days left" chips come from it. Restore refuses with a 409 that says why when the database objects (a unique value is taken, a reference is gone; `restore_trash_row` now maps those two errors), and the sheet shows the reason in place. Restoring several at once retries what failed while anything gets through, so a parent restored in the same batch lets its children follow. "Empty trash" and "Delete forever" went with G7.
- **Health:** the report format is fixed in [health-format.md](health-format.md). `admin_health_report` returns it for every capability, framework ones apart from plugins. pgdb, redix, relay, lineup, gateway and admin now report checks and metrics.
- **Users and Roles ported.** Users reads `list_users` (cursor pages by username; `status`, `role`, `not_role`, `no_role` and a `q` that searches email, name and username; each row carries `active_sessions`, counted for the page in one query) and `count_users_by_status` (the pills). The sheet loads one user with `get_user`, so a link from a role opens someone who is not on the loaded page. Its Sessions and Access keys tabs read `list_sessions` / `list_access_keys` with the user's username. Roles reads `list_roles`, `count_users_by_role` and `count_keys_by_scope`; its members come from `list_users(role=)`, the "Add people" picker from `list_users(not_role=)`, and its keys from `list_access_keys(scope=)`. Things to know:
  - The server now refuses what the sample page only pretended to: deactivating or locking yourself (`cannot_lock_self`), removing your own Superuser role (`cannot_demote_self`), and either of those to the last active Superuser (`last_superuser`); deleting the Superuser role (`built_in_role`); a taken email (`email_taken`), username (`username_taken`) or role name (`role_exists`) answers 409 with the reason instead of a database error.
  - `set_status` to Inactive or Locked now ends the user's sessions (`sessions_revoked`), as the dialog says. `set_password` already did.
  - Cut with the controls that needed history that does not exist: the "Added" column and date (system tables such as `_users` have no `created_at`; the sheet shows who added the user), sorting by column (the list is paged by username on the server), the member avatars on role cards, and the "this browser" marker on sessions (the API does not say which session is the caller's). Ending sessions and resetting the password are disabled on your own account so the console does not sign you out; "Max sessions" shows no platform default because there is no setting that holds one.
  - The password meter is a hint only (12 characters, mixed classes); the server's zxcvbn check decides, and its reason is shown under the field.
  - Deleting a role strips it from users; keys scoped to it keep the text but lose the access (authn intersects a key's scopes with its owner's roles on every call).
  - `list_sessions` now accepts GET and QUERY like the other reads.
- **Sessions and Access keys ported.** Sessions reads `list_sessions` (`state` may be several, comma-separated, or `online`; `session_type` Fixed/Extended; `q` over IP and the owner's username and email) and `count_sessions_by_state` (the pills, with "Online now"). Access keys reads `list_access_keys` (`state`, `q`, `scope`) and `count_keys_by_state`. Both list endpoints now return each row's owner as `user_username` / `user_email` / `user_name` (one grouped lookup per page), and keys return `created_by`. Things to know:
  - "Client" is read from the browser's User-Agent text in the page (G16); grouping by user is done on the rows already loaded.
  - The API does not say which session is the caller's, so the "this browser" marker is gone. Ending a session of your own account asks first and warns that you may be signed out.
  - "Clear ended" calls `prune_sessions` / `prune_access_keys` and asks how old (over 30 days, over a week, or every ended one), because that is what the server deletes by; the 14-day "expiring soon" window of the sample page is the server's 7 days.
  - `_access_keys` has no `created_at`, so the sheet shows who created the key, not when. The ARC_API_KEY line was dropped (nothing reads that name).
  - Rotate (G17) is `create_access_key` with the same owner, scopes and label, then `revoke_access_key` on the old prefix; if the revoke fails the dialog says the old key is still active. Revoking a key used in the last 24 hours asks for its label to be typed.
  - The owner picker searches active users; scopes offered are the owner's roles except Superuser, and the server still checks them.
  - `data/admin.ts` no longer holds sample users, roles, sessions or keys.
- **Jobs ported.** Scheduled reads `list_scheduled_jobs`, which now returns each task's latest 12 runs of any kind (hand-queued runs count, not just the schedule's), so the run strip, last run, success rate and "failing" banner come from one call. The four tiles and the sidebar badge read `get_job_stats` (counts by status, runs and failures in the last 24 hours, manual runs, the latest failure, queue names). The log reads `list_job_log` in cursor pages with server-side filters (result, schedule or manual, worker, queue, task, free text over task and error), and a run opens from `get_job_run`.
  - Cut: "Run now", "Run a task" and "Run again" (G19, nothing enqueues a task by name), the task description column (the schedule has none), and "Runs kept".
  - "Next up", the next five runs and the cron helper are computed in the page from the cron expression; all times are UTC.
  - The page polls every 5 s while a run is queued or running, and every 30 s otherwise (stats) so the badge stays fresh.
- **Files ported (File Manager: Files, Storage, Settings).** Every list shows an icon for the kind of file (image, document, spreadsheet) and its extension, never the file itself, images included. The file is fetched only when someone asks: `get_filer_file_url` makes the link when Preview, Copy link or Download is pressed (a private file's link is signed then, with its lifetime in `expires_in`), and `list_filer_files` takes `with_urls=false` so a page of files signs nothing (the classic console still gets urls by default). Preview is offered only for the types the server serves inline (PNG, JPEG, GIF, WebP, PDF).
  - `list_filer_files` gained `kind` (image / doc / sheet, by content type), `hide_deleted`, and uploader in `q`; `count_filer_files` feeds the type pills, the infected banner and the sidebar badge; `get_filer_file_usage` lists the rows whose FILE or MULTIFILE field points at a file (at most 20) for "Used in" and the delete warning.
  - Cut: "Scan again" / "Check again" as a re-scan (G21; "Check again" only re-reads the scanner's status, which is a live check), editing a file's name, folder or access (G22), and the total size of a filtered list.
  - Upload sends one file at a time to `/files/upload` (no progress bar: a plain fetch has none), checks type and size against the settings first, and takes an optional folder written the way the server wants it (`hr/contracts`, up to four levels, no leading slash). The allowed types are exact media types: `image/*` is not accepted by the server, and a list never set means the default list, which `list_filer_settings` now sends as `default`.
  - Storage: local is built in (no row, no edit, no uploads switch). Crate takes an endpoint and one API key only; S3 takes a bucket and either both keys or neither. Secrets are only ever picked by name from `secret_keys`.
  - Settings shows 8 of the `filer_*` keys, sends only the ones changed, and disables a key the server marks operator-only. The antivirus card also shows files waiting for a verdict and for how long.
- **Settings ported.** The page reads `list_settings` (now also GET) and groups by key prefix (G25, in the page). A value is saved with `set_setting`; **Use default** and typing the default again call the new `clear_setting`, which removes the stored value and keeps the description (`arc.settings.delete`). A description is edited with `set_setting_description` and put back with `reset_setting_description`. Server-only keys show their value and the `arc settings set` command, never a field. **New setting** (key, type, value, what it is for) is kept from the classic console.
  - Cut: "Set by … · when" (G24). `arc.settings` stores who set a value and when (`updated_by`, `updated_at`) but `list_all()` does not return them; adding the two fields to it is the only change needed if it is wanted later.
  - Units and "= 3 days" hints are read from the end of the key name (`_days`, `_hours`, `_bytes`, `_ms`…); the server sends no unit.
  - Sample data is gone from the whole console: the mock rows, schemas and stores are deleted, the account menu shows the signed-in person and **Sign out** works, and the README says so. Pages that are not yet real: none.

## Events — Done
Table hooks (relay), event-bus events with their subscribers (`arc.events`) and the signals that push `system.reload`: the same three parts `arc events` prints. One read-only endpoint, `get_event_registry` (`api/events_api.py`). It reports what the serving process has REGISTERED, not how often a handler ran; that exists only inside each process, so it is not shown. `hooks` is `null` (not `[]`) when relay is not enabled or too old to list them. Needs kernel with `arc.events.catalog()` and relay with `hooks()`.
