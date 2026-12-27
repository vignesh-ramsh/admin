import { call } from "./client";
import type {
  SettingWhen,
  AccessKeyPage,
  SettingEntry,
  FilerAntivirusStatus,
  FilerFileCounts,
  FilerFilePage,
  FilerFileUrl,
  FilerFileUsage,
  FilerSettingEntry,
  FilerStorageEntry,
  FilerStorageTestResult,
  FilerStoragesResponse,
  EventRegistry,
  JobRun,
  JobRunPage,
  JobStats,
  ScheduledJob,
  CreatedKey,
  KeyCounts,
  SessionCounts,
  AuditEntry,
  CreatedUser,
  RolePage,
  SessionPage,
  User,
  UserPage,
  UserStatus,
  DataJob,
  DataJobCounts,
  DataJobPage,
  ImportRowErrorPage,
  HealthReportV1,
  ImportPreview,
  MigrationPlan,
  ApplySchemaResult,
  Row,
  RowPage,
  SavedView,
  SchemaFileContent,
  SchemaPlanPreview,
  SchemaWorkspaceResponse,
  RenameResult,
  SchemaFileList,
  SchemaImpact,
  TableMeta,
  TableSchema,
  TrashPage,
  TrashRowDetail,
  ViewList,
  ViewQuery,
} from "./types";
import { fromFile, toFile } from "./schemaFile";

/* Typed wrappers over the whitelisted admin functions (admin/api/*.py).
   Reads go as GET or QUERY (QUERY carries a body, so large filters fit);
   everything that changes something is POST. */

export const tables = {
  meta: () => call<TableMeta[]>("list_table_meta", { surface: "data_browser" }, { method: "GET" }),
  schemaMeta: () => call<TableMeta[]>("list_table_meta", { surface: "schema_builder" }, { method: "GET" }),
  schema: (table: string) => call<TableSchema>("get_table_schema", { table }, { method: "GET" }),
  plugins: (surface: "data_browser" | "schema_builder") => call<string[]>("list_plugins", { surface }, { method: "GET" }),
};

export interface RowsRequest {
  table: string;
  filters?: Record<string, unknown> | null;
  search?: string[];
  order_by?: string[];
  after?: string | null;
  limit?: number;
  with_total?: boolean;
}

export const rows = {
  list: ({ table, filters, search, order_by, after, limit = 50, with_total = true }: RowsRequest) =>
    call<RowPage>(
      "list_rows",
      { table, filters: filters ?? null, search: search?.length ? search : null, order_by: order_by?.length ? order_by : null, after: after ?? null, limit, with_total },
      { method: "QUERY" },
    ),
  get: (table: string, id: string) => call<Row>("get_row", { table, id }, { method: "GET" }),
  save: (table: string, data: Record<string, unknown>) => call<{ id: string }>("save_row", { table, data }),
  saveMany: (table: string, ids: string[], patch: Record<string, unknown>) =>
    call<{ ok: true; count: number }>("save_rows_bulk", { table, ids, patch }),
  saveByFilter: (table: string, filters: Record<string, unknown> | null, search: string[] | null, patch: Record<string, unknown>) =>
    call<{ ok: true; count: number }>("save_rows_bulk_by_filter", { table, filters, search, patch }),
  /** `trash_ids` maps each deleted row id to its Trash entry (empty when more than 1000 rows went at once): what Undo restores. */
  remove: (table: string, id: string) => call<{ ok: true; trash_ids: Record<string, string> }>("delete_row", { table, id }),
  removeMany: (table: string, ids: string[]) => call<{ ok: true; count: number; trash_ids: Record<string, string> }>("delete_rows", { table, ids }),
  removeByFilter: (table: string, filters: Record<string, unknown> | null, search: string[] | null) =>
    call<{ ok: true; count: number; trash_ids: Record<string, string> }>("delete_rows_by_filter", { table, filters, search }),
};

export const audit = {
  /** `plugin` is the one that owns the table (its audit trail is `_audit_<plugin>`). */
  entries: (plugin: string, table: string, rowId: string) =>
    call<{ rows: AuditEntry[]; next_cursor: string | null }>("list_audit_entries", { plugin, table, row_id: rowId, limit: 50 }, { method: "QUERY" }),
};

export const views = {
  list: (table: string) => call<ViewList>("list_views", { table }, { method: "GET" }),
  save: (p: { table: string; name: string; query: ViewQuery; scope?: "personal" | "shared"; view_id?: string; is_default?: boolean }) =>
    call<SavedView>("save_view", p),
  setDefault: (table: string, viewId: string | null) => call<{ ok: true }>("set_default_view", { table, view_id: viewId }),
  reorder: (table: string, ids: string[]) => call<{ ok: true }>("reorder_views", { table, view_ids: ids }),
  remove: (viewId: string) => call<{ ok: true }>("delete_view", { view_id: viewId }),
};

export const schemaFiles = {
  list: (plugin: string) => call<SchemaFileList>("list_schema_files", { plugin }, { method: "GET" }),
  getSchema: (plugin: string, name: string) => call<SchemaFileContent>("get_schema_file", { plugin, name }, { method: "GET" }).then(fromFile),
  getPatch: (plugin: string, name: string) => call<SchemaFileContent>("get_patch_file", { plugin, name }, { method: "GET" }).then(fromFile),
  saveSchema: (plugin: string, name: string, content: SchemaFileContent) => call<{ ok: true }>("save_schema_file", { plugin, name, content: toFile(content) }),
  savePatch: (plugin: string, name: string, content: SchemaFileContent) => call<{ ok: true }>("save_patch_file", { plugin, name, content: toFile(content) }),
  /** `in_database`: the table (and `rows` of them) is still there: deleting the file does not drop it. null: not known. */
  deleteSchema: (plugin: string, name: string) => call<{ ok: true; table: string; in_database: boolean | null; rows: number | null }>("delete_schema_file", { plugin, name }),
  deletePatch: (plugin: string, name: string) => call<{ ok: true }>("delete_patch_file", { plugin, name }),
  rename: (plugin: string, name: string, newName: string, confirm = false) =>
    call<RenameResult>("rename_schema_file", { plugin, name, new_name: newName, confirm }),
  workspace: () =>
    call<SchemaWorkspaceResponse>("list_schema_workspace", {}, { method: "GET" }).then((r) => ({ ...r, files: r.files.map((f) => ({ ...f, content: fromFile(f.content) })) })),
  previewPlan: (plugin: string, name: string, kind: "schemas" | "patches", content: SchemaFileContent) =>
    call<SchemaPlanPreview>("preview_schema_plan", { plugin, name, kind, content: toFile(content) }, { method: "QUERY" }),
  plan: (plugin?: string, table?: string) => call<MigrationPlan>("preview_migration_plan", { plugin: plugin ?? null, table: table ?? null }, { method: "GET" }),
  applySchema: (plugin: string, name: string, confirm: boolean) => call<ApplySchemaResult>("apply_schema_file", { plugin, name, confirm }),
  applyPatch: (plugin: string, name: string, confirm: boolean) => call<ApplySchemaResult>("apply_patch_file", { plugin, name, confirm }),
  migrateCommand: (plugin?: string, table?: string) => call<{ command: string }>("get_migrate_command", { plugin: plugin ?? null, table: table ?? null }, { method: "GET" }),
  /** `patchRemoved` (a patch draft only): the ids of the patch's fields the draft drops. It limits the facts to the patch's own fields. */
  impact: (table: string, content: SchemaFileContent, patchRemoved?: string[]) =>
    call<SchemaImpact>("preview_schema_impact", { table, content: toFile(content), patch_removed: patchRemoved ?? null }, { method: "QUERY" }),
};

export const dataJobs = {
  list: (p: { direction?: "Import" | "Export"; status?: string; q?: string; after?: string | null; limit?: number }) =>
    call<DataJobPage>("list_data_jobs", { direction: p.direction ?? null, status: p.status ?? null, q: p.q?.trim() || null, after: p.after ?? null, limit: p.limit ?? 25 }, { method: "GET" }),
  counts: () => call<DataJobCounts>("count_data_jobs_by_status", {}, { method: "GET" }),
  get: (id: string) => call<DataJob>("get_data_job", { job_id: id }, { method: "GET" }),
  rowErrors: (id: string, after?: string | null) => call<ImportRowErrorPage>("list_import_row_errors", { job_id: id, after: after ?? null, limit: 50 }, { method: "GET" }),
  commit: (id: string) => call<{ id: string }>("commit_import", { job_id: id }),
  resume: (id: string) => call<{ id: string }>("resume_import", { job_id: id }),
  replaceFile: (id: string, file: string) => call<{ id: string }>("replace_import_file", { job_id: id, file }),
  prune: (olderThanDays = 30) => call<{ ok: boolean; deleted: number }>("prune_data_import_export_log", { older_than_days: olderThanDays }),
  startExport: (p: { table: string; fields: string[]; format: "csv" | "xlsx"; filters?: Record<string, unknown> | null; search?: string[] | null; order_by?: string[] }) =>
    call<{ id: string }>("start_export", { table: p.table, fields: p.fields, format: p.format, filters: p.filters ?? null, search: p.search?.length ? p.search : null, order_by: p.order_by?.length ? p.order_by : null }),
  previewImport: (fileId: string) => call<ImportPreview>("preview_import_columns", { file: fileId }, { method: "GET" }),
  startImport: (p: { table: string; file: string; column_mapping: Record<string, string>; on_error: "abort" | "skip"; import_type: "insert" | "update" | "upsert"; match_on?: string[] | null; null_on_empty?: boolean }) =>
    call<{ id: string }>("start_import", { ...p, match_on: p.match_on?.length ? p.match_on : null }),
};

export const health = {
  report: () => call<HealthReportV1>("admin_health_report", {}, { method: "GET" }),
};

export const trash = {
  list: (p: { table?: string; dropType?: string; q?: string; deletedAfter?: string; deletedBefore?: string; after?: string | null; limit?: number }) =>
    call<TrashPage>(
      "list_trash_rows",
      { table: p.table ?? null, drop_type: p.dropType ?? null, q: p.q?.trim() || null, deleted_after: p.deletedAfter ?? null, deleted_before: p.deletedBefore ?? null, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  tables: () => call<string[]>("list_trash_tables", {}, { method: "GET" }),
  get: (trashId: string) => call<TrashRowDetail>("get_trash_row", { trash_id: trashId }, { method: "GET" }),
  restore: (trashId: string) => call<{ id: string; table: string }>("restore_trash_row", { trash_id: trashId }),
  /** One chunk of "restore every deleted row the list's filter matches"; call again with `next_cursor` until it is null. */
  restoreByFilter: (p: { table?: string; q?: string; deletedAfter?: string; deletedBefore?: string; after?: string | null; limit?: number }) =>
    call<{ changed: number; skipped: Record<string, number>; first_error: string | null; next_cursor: string | null }>(
      "restore_trash_by_filter",
      { table: p.table ?? null, q: p.q?.trim() || null, deleted_after: p.deletedAfter ?? null, deleted_before: p.deletedBefore ?? null, after: p.after ?? null, limit: p.limit ?? 50 },
    ),
};

/** How a request names a user: by username, or by email when that is what it was given (a username has no `@`). */
const person = (login: string) => (login.includes("@") ? { email: login } : { username: login });

export const users = {
  list: (p: { q?: string; status?: string; role?: string; notRole?: string; noRole?: boolean; after?: string | null; limit?: number }) =>
    call<UserPage>(
      "list_users",
      { q: p.q?.trim() || null, status: p.status || null, role: p.role || null, not_role: p.notRole || null, no_role: !!p.noRole, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  get: (id: string) => call<User>("get_user", { user_id: id }, { method: "GET" }),
  counts: () => call<{ counts: Record<UserStatus, number> }>("count_users_by_status", {}, { method: "GET" }),
  /** Every user's id, username and email: the lookup that names the owner of a session or key. */
  emails: () => call<{ id: string; username: string | null; email: string }[]>("list_user_emails", {}, { method: "GET" }),
  create: (p: { username: string; email: string; password: string; roles: string[]; full_name?: string }) =>
    call<CreatedUser>("create_user", { username: p.username, email: p.email, password: p.password, roles: p.roles, full_name: p.full_name?.trim() || null }),
  updateProfile: (login: string, p: { full_name: string; max_sessions: number | null; allowed_ips: string[] }) =>
    call<{ ok: true }>("update_profile", {
      ...person(login),
      full_name: p.full_name,
      allowed_ips: p.allowed_ips,
      max_sessions: p.max_sessions,
      clear_max_sessions: p.max_sessions === null,
    }),
  /** One chunk of a bulk action over every user the list's filter matches; call again with `next_cursor` until it is null. */
  bulkByFilter: (p: { action: "Active" | "Inactive" | "sign_out"; q?: string; status?: string; role?: string; noRole?: boolean; after?: string | null; limit?: number }) =>
    call<{ changed: number; sessions_ended: number; skipped: Record<string, number>; first_error: string | null; next_cursor: string | null }>(
      "bulk_users_by_filter",
      { action: p.action, q: p.q?.trim() || null, status: p.status || null, role: p.role || null, no_role: !!p.noRole, after: p.after ?? null, limit: p.limit ?? 100 },
    ),
  setStatus: (login: string, status: UserStatus) => call<{ ok: true; sessions_revoked: number }>("set_status", { ...person(login), status }),
  addRole: (login: string, role: string) => call<{ ok: true; has_roles: string[] }>("add_role", { ...person(login), role }),
  removeRole: (login: string, role: string) => call<{ ok: true; has_roles: string[] }>("remove_role", { ...person(login), role }),
  setPassword: (login: string, password: string) => call<{ ok: true; sessions_revoked: number }>("set_password", { ...person(login), password }),
  setMfaRequired: (login: string, enableMfa: boolean) => call<{ ok: true; enable_mfa: boolean }>("set_user_mfa_required", { ...person(login), enable_mfa: enableMfa }),
  /** Clears their signing key — their next login must enroll a fresh one. `terminateSessions` is a separate choice: rotation alone leaves existing sessions running. */
  rotateSigningKey: (login: string, terminateSessions: boolean) => call<{ ok: true; sessions_revoked: number }>("rotate_signing_key", { ...person(login), terminate_sessions: terminateSessions }),
};

export const roles = {
  list: (p: { q?: string; after?: string | null; limit?: number }) =>
    call<RolePage>("list_roles", { q: p.q?.trim() || null, after: p.after ?? null, limit: p.limit ?? 100 }, { method: "GET" }),
  /** {role: members} */
  memberCounts: () => call<Record<string, number>>("count_users_by_role", {}, { method: "GET" }),
  /** {role: live keys scoped to it} */
  keyCounts: () => call<Record<string, number>>("count_keys_by_scope", {}, { method: "GET" }),
  create: (name: string, description: string | null) => call<{ id: string }>("create_role", { name, description }),
  update: (name: string, description: string | null) => call<{ id: string }>("update_role", { name, description }),
  setMfaRequired: (name: string, enableMfa: boolean) => call<{ ok: true; enable_mfa: boolean }>("set_role_mfa_required", { name, enable_mfa: enableMfa }),
  remove: (name: string) => call<{ ok: true; users_updated: number }>("delete_role", { name }),
};

export const sessions = {
  list: (p: { login?: string; q?: string; state?: string; sessionType?: string; after?: string | null; limit?: number }) =>
    call<SessionPage>(
      "list_sessions",
      { ...(p.login ? person(p.login) : {}), q: p.q?.trim() || null, state: p.state ?? null, session_type: p.sessionType || null, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  counts: () => call<{ counts: SessionCounts }>("count_sessions_by_state", {}, { method: "GET" }),
  revoke: (id: string) => call<{ ok: true }>("revoke_session", { session_id: id }),
  /** One chunk of "end every live session the list's filter matches"; call again with `next_cursor` until it is null. */
  endByFilter: (p: { q?: string; state?: string; sessionType?: string; after?: string | null; limit?: number }) =>
    call<{ changed: number; skipped: Record<string, number>; first_error: string | null; next_cursor: string | null }>(
      "end_sessions_by_filter",
      { q: p.q?.trim() || null, state: p.state || null, session_type: p.sessionType || null, after: p.after ?? null, limit: p.limit ?? 100 },
    ),
  clearFor: (login: string) => call<{ ok: true; revoked: number }>("clear_sessions", person(login)),
  /** Deletes the records of sessions that ended more than this many days ago (0: every ended one). */
  prune: (olderThanDays: number) => call<{ ok: true; deleted: number }>("prune_sessions", { older_than_days: olderThanDays }),
};

export const accessKeys = {
  list: (p: { login?: string; q?: string; scope?: string; state?: string; after?: string | null; limit?: number }) =>
    call<AccessKeyPage>(
      "list_access_keys",
      { ...(p.login ? person(p.login) : {}), q: p.q?.trim() || null, scope: p.scope ?? null, state: p.state ?? null, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  counts: () => call<{ counts: KeyCounts }>("count_keys_by_state", {}, { method: "GET" }),
  create: (p: { login: string; scopes: string[]; label: string; expiresInDays: number | null; allowedIps: string[] }) =>
    call<CreatedKey>("create_access_key", { ...person(p.login), scopes: p.scopes, label: p.label, expires_in_days: p.expiresInDays, allowed_ips: p.allowedIps }),
  setAllowedIps: (keyPrefix: string, allowedIps: string[]) =>
    call<{ ok: true; allowed_ips: string[] | null }>("update_access_key_ips", { key_prefix: keyPrefix, allowed_ips: allowedIps }),
  revoke: (keyPrefix: string) => call<{ ok: true }>("revoke_access_key", { key_prefix: keyPrefix }),
  prune: (olderThanDays: number) => call<{ ok: true; deleted: number }>("prune_access_keys", { older_than_days: olderThanDays }),
};

export const jobs = {
  scheduled: () => call<ScheduledJob[]>("list_scheduled_jobs", {}, { method: "GET" }),
  stats: () => call<JobStats>("get_job_stats", {}, { method: "GET" }),
  log: (p: { q?: string; status?: string; jobType?: string; executor?: string; queue?: string; task?: string; after?: string | null; limit?: number }) =>
    call<JobRunPage>(
      "list_job_log",
      { q: p.q?.trim() || null, status: p.status || null, job_type: p.jobType || null, executor: p.executor || null, queue: p.queue || null, task_name: p.task || null, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  runFailed: (task: string) => call<{ ok: boolean }>("run_failed_job", { task_name: task }),
  run: (id: string) => call<JobRun>("get_job_run", { run_id: id }, { method: "GET" }),
};

export const events = {
  registry: () => call<EventRegistry>("get_event_registry", {}, { method: "GET" }),
};

export const filer = {
  files: (p: { q?: string; kind?: string; status?: string; storage?: string; private?: boolean; after?: string | null; limit?: number }) =>
    call<FilerFilePage>(
      "list_filer_files",
      // the list shows icons only: no link is made until someone opens or copies one file
      { q: p.q?.trim() || null, kind: p.kind || null, status: p.status || null, storage: p.storage || null, private: p.private ?? null, hide_deleted: !p.status, with_urls: false, after: p.after ?? null, limit: p.limit ?? 50 },
      { method: "GET" },
    ),
  counts: () => call<FilerFileCounts>("count_filer_files", {}, { method: "GET" }),
  url: (fileId: string) => call<FilerFileUrl>("get_filer_file_url", { file_id: fileId }, { method: "GET" }),
  usage: (fileId: string) => call<FilerFileUsage>("get_filer_file_usage", { file_id: fileId }, { method: "GET" }),
  remove: (fileId: string) => call<{ ok: true }>("delete_filer_file", { file_id: fileId }),
  settings: () => call<FilerSettingEntry[]>("list_filer_settings", {}, { method: "GET" }),
  saveSettings: (values: Record<string, string | boolean>) => call<{ updated: string[] }>("set_filer_settings", { values }),
  antivirus: () => call<FilerAntivirusStatus>("get_filer_antivirus_status", {}, { method: "GET" }),
  storages: () => call<FilerStoragesResponse>("list_filer_storages", {}, { method: "GET" }),
  saveStorage: (values: Partial<FilerStorageEntry>) => call<{ title: string; created: boolean }>("save_filer_storage", { values }),
  deleteStorage: (title: string) => call<{ deleted: string }>("delete_filer_storage", { title }),
  testStorage: (title: string) => call<FilerStorageTestResult>("test_filer_storage", { title }),
  setDefaultStorage: (title: string) => call<{ default: string }>("set_default_filer_storage", { title }),
};

export const settings = {
  list: () => call<SettingEntry[]>("list_settings", {}, { method: "GET" }),
  set: (key: string, value: string) => call<{ key: string } & SettingWhen>("set_setting", { key, value }),
  /** Back to the default the code declares. The description stays. */
  clear: (key: string) => call<{ key: string; cleared: boolean } & SettingWhen>("clear_setting", { key }),
  create: (p: { key: string; value: string; type: "str" | "int" | "float" | "bool"; description: string }) =>
    call<{ key: string }>("set_setting", { key: p.key, value: p.value, value_type: p.type, description: p.description }),
  setDescription: (key: string, description: string) => call<SettingEntry>("set_setting_description", { key, description }),
  resetDescription: (key: string) => call<SettingEntry | { key: string; removed: true }>("reset_setting_description", { key }),
};
