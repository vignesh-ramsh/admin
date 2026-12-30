/* Shared response shapes mirroring admin/api/*.py return values. */

/** admin_health: each capability's own health() as it returned it (the classic UI reads this). */
export interface HealthReport {
  [capability: string]: { ok: boolean; [key: string]: unknown };
}

export type HealthStatus = "ok" | "warning" | "down";
export interface HealthCheck {
  label: string;
  status: HealthStatus;
  detail: string;
  ms?: number;
}
export interface HealthMetric {
  label: string;
  value: string | number | boolean | null;
  unit?: string;
  hint?: string;
}
/** One capability's card. `status` is null when it has no health() (`reported` false). */
export interface HealthCard {
  capability: string;
  plugin: string;
  /** What people see instead of the plugin's name (plugin.toml `title`, else made from the name), at most 20 characters. */
  title: string;
  /** plugin.toml `description`, one line; empty when there is none. */
  description: string;
  /** Version number of the plugin's logo file, or null when it has none: the picture is get_plugin_logo?plugin=&v=. */
  logo: number | null;
  /** True when the logo is an SVG, which the page draws as a one-colour icon in the status colour. */
  logo_icon: boolean;
  version: string | null;
  /** The git branch of the plugin's own repository; null when it is not one. */
  branch: string | null;
  status: HealthStatus | null;
  summary: string;
  checks: HealthCheck[];
  metrics: HealthMetric[];
  /** False when the card was built from a legacy report (its scalars became metrics). */
  standard: boolean;
  reported: boolean;
  ms: number | null;
  raw: Record<string, unknown> | null;
}
/** admin_health_report; the format is in docs/health-format.md. */
export interface HealthReportV1 {
  checked_at: string;
  framework: { name: string; version: string };
  /** Worst status among the framework capabilities. */
  status: HealthStatus;
  /** Worst status among everything that reports. */
  overall: HealthStatus;
  system: HealthCard[];
  plugins: HealthCard[];
}

export interface FieldMeta {
  id: string;
  name: string;
  type: string;
  required: boolean;
  unique: boolean;
  primary_key: boolean;
  length: number | null;
  /** The shortest text allowed (pgdb Field.min_length); null: no minimum. */
  min_length: number | null;
  precision: number | null;
  scale: number | null;
  default: unknown;
  /** UUID only: an empty value on a new row becomes a generated UUID (pgdb Field.auto_generate). */
  auto_generate: boolean;
  options: string[] | null;
  target: string | null;
  target_field: string | null;
  is_column: boolean;
  list: boolean;
  /** UI-only section hint for the Row Editor — null means ungrouped. */
  group: string | null;
}

/** A layout break in a schema file's `fields` list: not a field (no id, no name), UI-only. */
export interface LayoutBreak {
  break: "tab" | "section" | "column";
  /** Tab label (required) or section title (optional); a column break has none. */
  label?: string;
  /** Section only: starts collapsed in Row Details. */
  collapsed?: boolean;
}
/** One step of a table's layout, in file order: a break, or the field placed there. */
export type LayoutEntry = LayoutBreak | { field: string };

export interface TableSchema {
  table: string;
  plugin: string;
  system: boolean;
  audit: boolean;
  child: boolean;
  /** Physical names of the tables that own this child table (each has a Child table field for it): none yet, one or
   *  several. Empty when `child` is false. */
  parent_tables: string[];
  fields: FieldMeta[];
  system_fields: FieldMeta[];
  /** How Row Details lays the table out; empty when the schema file has no layout breaks. */
  layout?: LayoutEntry[];
  /** The other plugins' patches on this table: who added which fields, and each patch's own layout breaks. */
  patches?: { plugin: string; fields: string[]; layout: LayoutEntry[] }[];
  indexes: Array<Record<string, unknown>>;
}

export type Row = Record<string, unknown>;

/** admin.list_rows()'s cursor-paginated shape (admin._pagination.cursor_page)
 *  — every cursor-paginated list endpoint in the app returns this same
 *  shape now, not a bare array. */
export interface RowPage {
  rows: Row[];
  next_cursor: string | null;
  /** Null when the request asked for no count (`with_total: false`). */
  total: number | null;
  /** list_rows only: `total` stopped at the server's count cap, so more rows match than it says (show "10,000+"). */
  total_capped?: boolean;
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  /** Every member must sign in with a signing key (or whatever second factor is enabled) — same OR as User.enable_mfa, no per-user exemption. */
  enable_mfa: boolean;
  created_by: string | null;
  updated_by: string | null;
}

/** "Flagged" is never set from here — only authn's own verify_mfa sets it, when a signing key is resubmitted for
 * an account that already has one on file. It's listed, filterable and countable, never a set_status target. */
export type UserStatus = "Active" | "Inactive" | "Locked" | "Flagged";

export interface User {
  id: string;
  email: string;
  username: string | null;
  full_name: string | null;
  status: UserStatus;
  has_roles: string[] | null;
  max_sessions: number | null;
  allowed_ips: string[] | null;
  failed_login_count: number;
  locked_until: string | null;
  last_login_at: string | null;
  theme: string | null;
  /** Requires a signing-key sign-in on top of the password, on its own (a role's own enable_mfa can also require it). */
  enable_mfa: boolean;
  /** A short, stable display value for their enrolled signing key (never the raw key) — null until they enroll one. */
  signing_key_fingerprint: string | null;
  created_by: string | null;
  updated_by: string | null;
  /** Sessions that are neither revoked nor expired. */
  active_sessions: number;
}

export interface CursorPage<T> {
  rows: T[];
  next_cursor: string | null;
  total: number;
}
export type UserPage = CursorPage<User>;
export type RolePage = CursorPage<Role>;

export interface Session {
  id: string;
  user: string;
  user_username: string | null;
  user_email: string | null;
  user_name: string | null;
  /** "Fixed" or "Extended", as chosen at sign-in. */
  session_type: string;
  expires_at: string;
  revoked_at: string | null;
  ip_address: string | null;
  user_agent: string | null;
  last_seen_at: string | null;
}
export type SessionPage = CursorPage<Session>;

export interface AccessKey {
  id: string;
  user: string;
  user_username: string | null;
  user_email: string | null;
  user_name: string | null;
  created_by: string | null;
  key_prefix: string;
  label: string | null;
  scopes: string[] | null;
  /** The key's own IP list. Null: it has none, and the owner's applies. */
  allowed_ips: string[] | null;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}
export type AccessKeyPage = CursorPage<AccessKey>;
export interface SessionCounts { active: number; online: number; expired: number; revoked: number }
export interface KeyCounts { active: number; expiring: number; expired: number; revoked: number }
export interface CreatedKey {
  /** The whole key. Shown once; only its prefix is stored. */
  key: string;
  key_prefix: string;
  id: string;
}

export interface CreatedUser {
  id: string;
  /** Only when the server made the password up (none was sent). */
  generated_password: string | null;
  skipped_unknown_roles: string[];
}

/* Editable schema/patch file content — the raw JSON shape on disk
   (docs/arc.MD §3.9), what get_schema_file returns and save_schema_file
   accepts. */
export interface SchemaField {
  id: string;
  name: string;
  type: string;
  required?: boolean;
  unique?: boolean;
  primary_key?: boolean;
  length?: number;
  /** Editor-only: the shortest text allowed. The file holds both ends in `length`, as {"gte", "lte"} or {"eq"}
   *  (api/schemaFile.ts turns one into the other). */
  min_length?: number;
  precision?: number;
  scale?: number;
  default?: unknown;
  /** UUID only: leave it empty on a new row and one is generated (pgdb Field.auto_generate). Off when absent. */
  auto_generate?: boolean;
  options?: string[];
  target?: string;
  target_field?: string;
  /** A child table's `parent` column only: the physical names of the tables that own its rows (none, one or several). */
  parents?: string[];
  list?: boolean;
  /** Audit trail, on an audited table (pgdb Field.audit_ignore / audit_hide): a change to only fields marked
   *  audit_ignore writes no history row; an audit_hide field's value never reaches the history. */
  audit_ignore?: boolean;
  audit_hide?: boolean;
  /** Legacy UI-only section hint. Still read (as a section break) when a file has no breaks;
   *  the Schema Builder writes section breaks instead. */
  group?: string;
  /** Editor-only, never sent: the layout breaks just above this field in the file
   *  (api/schemaFile.ts turns them into `{"break": ...}` entries and back). */
  breaks?: LayoutBreak[];
}

export interface SchemaIndex {
  key: string;
  fields: string[];
}

export interface SchemaFileContent {
  system?: boolean;
  audit?: boolean;
  child?: boolean;
  fields: SchemaField[];
  index?: SchemaIndex[];
  /** Composite-unique groups (psqldb/model.py's _parse_unique_together) —
   *  same {key, fields} shape as `index`, schema-only (never valid on a
   *  patch file). A single field's own "unique": true already covers the
   *  one-column case; this is for a natural key spanning 2+ columns. */
  unique_together?: SchemaIndex[];
}

/** admin.list_schema_workspace(): every schema and patch file the builder shows, with its content. */
export interface SchemaWorkspaceResponse {
  files: { plugin: string; kind: "schemas" | "patches"; name: string; content: SchemaFileContent; applied: boolean; read_only: boolean }[];
}

/** admin.preview_schema_plan(): what applying an unsaved draft would do. Nothing is written. */
export interface SchemaPlanPreview {
  ok: boolean;
  table: string;
  empty: boolean;
  ops: MigrationOp[];
  warnings: string[];
}

/** admin.rename_schema_file(): confirm=false only describes what would happen. */
export interface RenameResult {
  ok: boolean;
  renamed: boolean;
  old_table: string;
  new_table: string;
  message: string;
  warnings: string[];
}

export interface SchemaFileList {
  schemas: string[];
  patches: string[];
}

/** One registered table's metadata (admin.list_table_meta).
 *  `name` is the schema FILE STEM ("Department") — the ONLY valid value for
 *  a REFERENCE/TABLE field's `target`. `table` is the physical, slugified
 *  name ("department"), for display and schema lookups only. Setting
 *  `target` to the physical name does not resolve and breaks every query. */
export interface TableMeta {
  name: string;
  table: string;
  plugin: string;
  system: boolean;
  child: boolean;
  audit: boolean;
  /** For a child table, the physical names of the tables that own it (resolved server-side from their TABLE
   *  fields): none yet, one or several. Empty otherwise. */
  parent_tables: string[];
  /** False while the schema file exists only on disk (its table is not migrated yet). */
  applied: boolean;
  /** Rows cannot be written through the generic Data Browser (own screen or trigger-managed). */
  read_only: boolean;
  /** This table's own REFERENCE fields; `target` is another table's `name`. */
  references: { field: string; target: string }[];
}

export interface AuditEntry {
  id: string;
  table: string;
  row_id: string;
  /** An update lists only the fields that changed (before/after); a delete or a restore from the Trash is an
   *  `event` with no values. */
  changes: { before: Record<string, unknown> | null; after: Record<string, unknown> | null; event?: "deleted" | "restored" | null };
  changed_by: string | null;
  changed_at: string;
}

export interface MigrationOp {
  kind: string;
  table: string;
  plugin: string;
  description: string;
  destructive: boolean;
  source: string;
  /** Idempotent upkeep that every plan carries; not something to review. */
  maintenance?: boolean;
}

export interface MigrationPlan {
  empty: boolean;
  ops: MigrationOp[];
  warnings: string[];
}

/* apply_schema_file / apply_patch_file — table-scoped "Apply Now" (2026-07-17).
   confirm=false returns this as a dry preview (applied is always false);
   confirm=true either applies for real (applied: true, migration_file +
   process_warning set) or, if the DB already matched, applies nothing. */
export interface ApplySchemaResult {
  ok: boolean;
  table: string;
  empty: boolean;
  applied: boolean;
  ops: MigrationOp[];
  warnings: string[];
  migration_file: string | null;
  process_warning: string | null;
}

/** admin.list_settings() — one row per setting. Secrets are never in it (they are listed and revealed with the
 *  `arc settings` command on the server only). */
/** `type`/`default`/`doc` come from whatever plugin called
 *  `kernel.settings.declare(key, type=..., default=..., doc=...)` at
 *  boot — `type` is `null` for a key nobody ever declared a type for
 *  (still perfectly valid, just always a plain string, exactly like
 *  before typed settings existed). `default` is only ever meaningful
 *  when `type` is set; it mirrors whatever Python value the plugin
 *  declared (a real number/bool for int/float/bool, a string for str). */
export interface SettingEntry {
  key: string;
  kind: "setting";
  value: string | null;
  type: "int" | "float" | "bool" | "str" | null;
  default: number | boolean | string | null;
  /** What the page shows: the copy of the description kept in the settings store, which is the code's text
   *  until an administrator rewrites it. */
  doc: string;
  /** The description the code declares: what "Reset to original" brings back. Empty for a key nobody declares. */
  code_doc: string;
  doc_edited: boolean;
  doc_by: string | null;
  doc_at: string | null;
  /** The value can only be changed on the server (`arc settings set`), never from this console. */
  operator_only: boolean;
  /** When a saved change is used: `live` within a second, `restart` after `arc restart` (the running processes
   *  keep the value they started with), `deploy` at the next `arc deploy`. null for a key no code declares;
   *  missing from a server older than these labels, which the page treats as unknown. */
  applies?: SettingApplies | null;
  /** The running processes still using the value they started with: a `restart` setting saved since they
   *  started. Empty (or missing) when nothing waits. */
  waiting?: { pid: number; role: string }[];
}

export type SettingApplies = "live" | "restart" | "deploy";
/** What set_setting and clear_setting answer about when the change is used (older servers leave it out). */
export type SettingWhen = Partial<Pick<SettingEntry, "applies" | "waiting">>;

/** admin.list_job_log() — one row per execution, regardless of whether it
 *  ran via relay's in-process fallback or a real lineup worker/scheduler. */
export interface JobLogEntry {
  id: string;
  task_name: string;
  queue: string;
  executor: "relay" | "lineup";
  job_type: "Scheduler" | "Task";
  queued_by: string | null;
  status: "success" | "failed";
  error: string | null;
  started_at: string;
  finished_at: string;
  duration_ms: number;
}

/** admin.list_filer_settings() — one entry per known filer_* setting,
 *  whether or not it has a value yet. `kind` drives the form control:
 *  "bool" -> checkbox, "int" -> number input, "select:a,b" -> dropdown,
 *  "text" -> text input. No secret is ever in it (the S3 credentials are set
 *  with `arc settings set <key> <value> --secret`). */
export interface FilerSettingEntry {
  key: string;
  kind: string;
  // A "bool"-kind entry (filer_scan_public/filer_scan_private, both
  // declared type=bool) comes back as a real JSON boolean, and an "int"-
  // kind entry (filer_max_upload_bytes, filer_purge_after_days, ...)
  // comes back as a real JSON number — arc.settings.get() coerces any
  // TYPED setting (declare(type=...)) before it's ever serialized, not
  // just bool ones (confirmed live: filer_max_upload_bytes's own
  // "kind":"int" response is a bare 26214400, not "26214400"). Only an
  // UNtyped key (no settings.declare(type=...) at all) stays a plain
  // string. This was previously (wrongly) declared string-only for
  // everything but bool, which is exactly what let FilerSettingsTab.tsx's
  // initialValue() compare a real boolean against the string "true" with
  // nothing catching it — same class of bug, now closed for int too.
  value: string | boolean | number | null;
  is_set: boolean;
  /** Can only be changed on the server (`arc settings set`), never from this console. */
  read_only?: boolean;
  /** What an unset value means, where the server has one the form must show (the allowed content types). */
  default?: string | null;
}

/** admin.list_filer_files() — a FilerFile row enriched with a ready-to-use
 *  download/preview `url` (signed if private, plain if public, null if
 *  the file isn't currently servable — pending scan, infected, deleted). */
export interface FilerFileRow {
  id: string;
  file_id: string;
  storage: string;
  storage_key: string;
  original_filename: string;
  content_type: string;
  size_bytes: number;
  checksum: string;
  private: boolean;
  path: string;
  status: FileStatus;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
  /** Only when the list is asked for links (the classic console does); the File Manager asks for one file's link instead. */
  url?: string | null;
}
export type FileStatus = "uploading" | "pending" | "clean" | "infected" | "skipped" | "deleted";
export type FilerFilePage = CursorPage<FilerFileRow>;
export interface FilerFileCounts {
  by_status: Partial<Record<FileStatus, number>>;
  by_kind: { image: number; doc: number; sheet: number };
  files: number;
  bytes: number;
}
export interface FilerFileUrl {
  url: string;
  private: boolean;
  expires_in: number | null;
}
export interface FilerFileUsage {
  rows: { table: string; field: string; id: string }[];
  more: boolean;
}

/** admin.get_filer_antivirus_status() — a live connectivity check against
 *  the configured ClamAV socket, not a cached/assumed value. */
export interface FilerAntivirusStatus {
  engine: string;
  socket: string;
  connected: boolean;
  version: string | null;
  scan_public: boolean;
  scan_private: boolean;
  available_engines: string[];
  pending_scans: number;
  oldest_pending_seconds: number | null;
  max_scan_bytes: number;
}

/** The settings blob stored on a DataJob — shape depends on `direction`.
 *  Narrow with `job.direction === "Import"` before reading either. */
export interface ImportJobSettings {
  column_mapping: Record<string, string>;
  match_on: string[] | null;
  import_type: "insert" | "update" | "upsert";
  on_error: "abort" | "skip";
}

export interface ExportJobSettings {
  filters: Record<string, unknown> | null;
  search: string[] | null;
  /** Not there for an export made before exports had an order. */
  order_by?: string[];
  fields: string[];
  format: "csv" | "xlsx";
}

/** admin.start_import()/start_export()/get_data_job() — one unified row
 *  for both directions (admin/schemas/_data_import_export_job.json,
 *  2026-08-25 design). `stats` is direction-shaped too: import writes
 *  {total, succeeded, failed}, export writes {total, processed} — read
 *  defensively, keys outside a direction's own shape are simply absent,
 *  never present-but-zero. `download_url`/`scan_pending` are computed
 *  fresh on every get_data_job poll rather than stored (a signed URL
 *  expires, so it's never cached) and only ever populated for a
 *  Completed Export. */
export interface DataJob {
  id: string;
  table: string;
  direction: "Import" | "Export";
  status: "Queued" | "PendingReview" | "Running" | "Completed" | "CompletedWithErrors" | "Failed";
  file: string | null;
  settings: ImportJobSettings | ExportJobSettings;
  stats: { total: number | null; processed?: number; succeeded?: number; failed?: number } | null;
  started_at: string | null;
  finished_at: string | null;
  created_by: string | null;
  error: string | null;
  download_url: string | null;
  scan_pending: boolean;
  /** What an import's file was called when it was uploaded; null for an export or once the file is gone. */
  file_name: string | null;
}

/** admin.list_data_jobs(): newest first, cursor-paged. `download_url` is only computed by get_data_job. */
export type DataJobRow = Omit<DataJob, "download_url" | "scan_pending">;
export interface DataJobPage {
  rows: DataJobRow[];
  next_cursor: string | null;
  total: number | null;
}

/** admin.count_data_jobs_by_status(): every status is present, 0 when there are none. */
export interface DataJobCounts {
  counts: Record<DataJob["status"], number>;
}

export interface ImportRowErrorPage {
  rows: ImportRowError[];
  next_cursor: string | null;
  total: number | null;
}

export interface ImportRowError {
  id: string;
  row_number: number;
  raw_data: Record<string, unknown>;
  error: string | null;
}

export interface ImportPreview {
  columns: string[];
  sample_rows: string[][];
  row_count_hint: number | null;
}

/** What a _trash entry holds: a deleted row, one row of a dropped table, or a chunk of a dropped column's values. */
export type DropType = "Row" | "Table" | "Column";

/** admin.list_trash_rows() — one entry per un-restored _trash entry, any drop type. Only a "Row" is restored
 *  from the page; "Table" and "Column" entries are read-only there (the CLI recovers them, see trash_api.py). */
export interface TrashRow {
  id: string;
  table: string;
  drop_type: DropType;
  deleted_by: string | null;
  deleted_at: string;
  /** What the deleted row was called (its name or title), if the snapshot has one. */
  label?: string | null;
}

/** admin.list_trash_rows(): newest-deleted first, cursor-paged. `retention_days` is how long a deleted row stays
 *  restorable (relay's `trash_retention_days`); 0 means it is never purged. */
export interface TrashPage {
  rows: TrashRow[];
  next_cursor: string | null;
  total: number;
  retention_days: number;
}

/** admin.get_trash_row() — TrashRow plus the full pre-delete row snapshot. */
export interface TrashRowDetail extends TrashRow {
  /** The row (Row, Table), or for a Column entry its first 100 {"_row_id", <column>} values. */
  snapshot: Record<string, unknown> | Record<string, unknown>[];
  /** Column entries only: the dropped column, and how many values the entry holds in all. */
  column?: string | null;
  value_count?: number;
}

/** admin.list_filer_storages(): one named storage. `built_in` = local. Secrets appear only as the NAMES of
 *  secret settings. */
export interface FilerStorageEntry {
  title: string;
  kind: "local" | "s3" | "crate";
  endpoint: string;
  bucket: string;
  region: string;
  key_id_ref: string;
  secret_ref: string;
  redirect_always: boolean;
  redirect_over_mb: number;
  uploads_enabled: boolean;
  options: Record<string, unknown>;
  built_in: boolean;
  files: number;
  bytes: number;
}

export interface FilerStoragesResponse {
  storages: FilerStorageEntry[];
  secret_keys: string[];
  default: string | null;
}

export interface FilerStorageTestResult {
  ok: boolean;
  detail: string;
  ms: number;
}

/* Saved views (admin/api/views_api.py). `query` is the part of a list_rows call
   that says WHAT to look at, in list_rows' own formats. */
export interface ViewQuery {
  filters: Record<string, unknown> | null;
  search: string[];
  order_by: string[];
}

export interface SavedView {
  id: string;
  name: string;
  scope: "builtin" | "shared" | "personal";
  owner: string | null;
  query: ViewQuery;
  is_default: boolean;
  position: number;
  /** The caller may change or delete it (they own it; built-ins never are). */
  editable: boolean;
}

export interface ViewList {
  views: SavedView[];
  default_id: string | null;
}

/* admin.preview_schema_impact — what a draft would do to the rows already in its table. */
export interface FieldImpact {
  /** The live column name. */
  name: string;
  /** SELECT columns: rows per stored value. */
  option_usage?: Record<string, number>;
  /** Rows with a value (reported for a dropped or re-pointed field). */
  filled?: number;
  /** Rows that are NULL or blank (reported for a field made required). */
  blank?: number;
  /** Rows sharing a value with another row (reported for a field made unique). */
  duplicates?: number;
  /** Rows whose value would not read as the new type. */
  unconvertible?: number;
  /** Rows whose value is not among a SELECT's new options. */
  outside_options?: number;
  /** Rows whose text is longer than the new length. */
  too_long?: number;
  /** Rows whose text is shorter than the draft's minimum. */
  too_short?: number;
  /** Rows that would lose decimal places. */
  rounded?: number;
  /** Rows too large for the new precision. */
  overflow?: number;
  examples?: { duplicates?: string[]; unconvertible?: string[]; too_long?: string[]; too_short?: string[] };
}

export interface SchemaImpact {
  table: string;
  applied: boolean;
  row_count: number;
  fields: Record<string, FieldImpact>;
  unique_together: Record<string, { duplicates: number; examples: string[] }>;
}

/* ---- Jobs ---- */
/** "cancelled": a shutdown cut the job off before it finished. */
export type RunStatus = "Queued" | "Running" | "success" | "failed" | "cancelled";

/** One execution in relay's job log. Not every column is set on every row: a queued run has no start yet. */
export interface JobRun {
  id: string;
  task_name: string;
  queue: string | null;
  executor: "relay" | "lineup" | null;
  job_type: "Scheduler" | "Task" | null;
  queued_by: string | null;
  status: RunStatus;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  queued_at: string | null;
  request_id: string | null;
  triggered_by: string | null;
  task_id: string | null;
  payload: unknown;
  claimed_by: string | null;
  lease_expires_at: string | null;
}
export type JobRunPage = CursorPage<JobRun>;

export interface RecentRun {
  id: string;
  status: RunStatus;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
}
/** admin.list_scheduled_jobs(): live config (arc.lineup.scheduled_tasks()) with each task's recent runs from _job_log. */
export interface ScheduledJob {
  task_name: string;
  queue: string;
  cron: string;
  /** The task's latest runs of any kind, newest first (at most 12). */
  recent_runs: RecentRun[];
  last_run_at: string | null;
  last_status: RunStatus | null;
}
export interface JobStats {
  counts: Record<RunStatus, number>;
  runs_24h: number;
  failed_24h: number;
  manual_24h: number;
  latest_failed: { id: string; task_name: string } | null;
  queues: string[];
}

/* get_event_registry: what is registered to run when something happens, in the process serving the request. */
export interface HookRow {
  table: string;
  event: string;
  handler: string;
  plugin: string;
  file: string | null;
  line: number | null;
  /** Order among the hooks of the same table and event. */
  position: number;
}
export interface EventSubscriber { plugin: string; handler: string }
export interface EventRow {
  name: string;
  /** False: somebody subscribed to this name but no plugin declared that it emits it. */
  declared: boolean;
  plugin: string | null;
  doc: string | null;
  payload: string[];
  subscribers: EventSubscriber[];
}
export interface PushedSignals {
  signal: string | null;
  event: string;
  sent_by: string;
  stamps: string[];
}
export interface EventRegistry {
  /** null: the relay plugin is not enabled (or too old to list hooks). */
  hooks: HookRow[] | null;
  events: EventRow[];
  pushed: PushedSignals;
}
