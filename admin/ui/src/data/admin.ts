import { useSyncExternalStore } from "react";
import { ADMINS, CURRENT_USER, emailOf, rng } from "./db";
import { getRows } from "./mock";
import { NOW } from "../lib/format";

/* Everything the Access, Data-jobs, Trash, File Manager, Jobs and
   Settings screens read and change. Users, roles, sessions and files
   start from the same _users/_roles/_sessions/_files rows the Data
   Browser shows, so the two views of a thing never disagree. */

export function createStore<T>(init: () => T) {
  let v: T | null = null;
  const subs = new Set<() => void>();
  const get = () => (v ??= init());
  const set = (next: T | ((p: T) => T)) => {
    v = typeof next === "function" ? (next as (p: T) => T)(get()) : next;
    subs.forEach((f) => f());
  };
  const subscribe = (cb: () => void) => {
    subs.add(cb);
    return () => void subs.delete(cb);
  };
  return { get, set, use: (): T => useSyncExternalStore(subscribe, get) };
}

const T = NOW.getTime();
const at = (minutesAgo: number) => new Date(T - minutesAgo * 60000).toISOString();
const hex = (r: () => number, n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join("");
let seq = 0;
export const uid = (p = "id") => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}`;

/* ================= navigation hand-off ================= */

/** A page that links to a record of another page leaves its id here; the target page opens it. */
export const focusStore = createStore<{ kind: "user" | "role" | "key" | "run"; id: string } | null>(() => null);

/* ================= files & storage ================= */

export type FileStatus = "pending" | "clean" | "infected" | "skipped" | "deleted";
export interface FileRec {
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
  created_at: string;
  created_by: string;
  dataUrl?: string;
}
const PRIVATE = /^(offer-letter|payslip|id-proof|contract)/;
export const filesStore = createStore<FileRec[]>(() => {
  const avatars = getRows("employee").filter((e) => e.avatar).slice(0, 8);
  const base = getRows("_files").map((row, i): FileRec => {
    const r = rng(5150 + i);
    const name = String(row.filename);
    const scan = String(row.scan_status ?? "Clean");
    const fid = hex(r, 12);
    return {
      id: row.id, file_id: fid, storage: i % 5 === 0 ? "archive-s3" : "local", storage_key: `${name.split("-")[0]}/${fid.slice(0, 2)}/${fid}`, original_filename: name,
      content_type: String(row.content_type ?? "application/octet-stream"), size_bytes: Number(row.size ?? 0), checksum: `sha256:${hex(r, 16)}…`,
      private: PRIVATE.test(name), path: PRIVATE.test(name) ? "/hr/documents" : name.startsWith("invoice") || name.startsWith("price") ? "/crm/invoices" : name.startsWith("stock") ? "/inventory" : "/shared",
      status: scan === "Infected" ? "infected" : scan === "Pending" ? "pending" : "clean",
      created_at: i === 7 ? new Date(NOW.getTime() - 2 * 3600000).toISOString() : i === 12 ? new Date(NOW.getTime() - 4 * 60000).toISOString() : String(row.created_at),
      created_by: String(row.created_by ?? ADMINS[0]),
    };
  });
  const av = avatars.map((e, i): FileRec => {
    const r = rng(6160 + i);
    const fid = hex(r, 12);
    return { id: uid("file"), file_id: fid, storage: "local", storage_key: `avatar/${fid.slice(0, 2)}/${fid}`, original_filename: String(e.avatar), content_type: "image/jpeg", size_bytes: 40000 + Math.floor(r() * 160000), checksum: `sha256:${hex(r, 16)}…`, private: false, path: "/hr/avatars", status: "clean", created_at: String(e.created_at), created_by: String(e.created_by) };
  });
  return [...av, ...base].sort((a, b) => b.created_at.localeCompare(a.created_at));
});
export function fileUsage(f: FileRec): { table: string; field: string; rowId: string; label: string }[] {
  if (!f.original_filename.startsWith("avatar-")) return [];
  return getRows("employee").filter((e) => e.avatar === f.original_filename).map((e) => ({ table: "employee", field: "avatar", rowId: e.id, label: String(e.full_name) }));
}

export interface StorageRec {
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
  built_in: boolean;
}
export const SECRET_KEYS = ["filer_s3_archive_key_id", "filer_s3_archive_secret", "filer_crate_eu_key_id", "filer_crate_eu_secret"];
export const storagesStore = createStore<{ list: StorageRec[]; default: string }>(() => ({
  default: "local",
  list: [
    { title: "local", kind: "local", endpoint: "/var/lib/arc/filer", bucket: "", region: "", key_id_ref: "", secret_ref: "", redirect_always: false, redirect_over_mb: 0, uploads_enabled: true, built_in: true },
    { title: "archive-s3", kind: "s3", endpoint: "https://s3.ap-south-1.amazonaws.com", bucket: "acme-arc-archive", region: "ap-south-1", key_id_ref: "filer_s3_archive_key_id", secret_ref: "filer_s3_archive_secret", redirect_always: false, redirect_over_mb: 20, uploads_enabled: true, built_in: false },
    { title: "crate-eu", kind: "crate", endpoint: "https://crate.eu-central.example.net", bucket: "arc-eu", region: "eu-central", key_id_ref: "filer_crate_eu_key_id", secret_ref: "filer_crate_eu_secret", redirect_always: true, redirect_over_mb: 0, uploads_enabled: false, built_in: false },
  ],
}));

export interface FilerSettings {
  scan_public: boolean;
  scan_private: boolean;
  clamav_socket: string;
  max_upload_mb: number;
  allowed_content_types: string[];
  verify_content_type: boolean;
  allow_public_uploads: boolean;
  purge_after_days: number;
}
export const filerSettingsStore = createStore<FilerSettings>(() => ({
  scan_public: true, scan_private: true, clamav_socket: "/run/clamav/clamd.ctl", max_upload_mb: 25,
  allowed_content_types: ["image/*", "application/pdf", "text/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  verify_content_type: true, allow_public_uploads: false, purge_after_days: 30,
}));

/* ================= background jobs ================= */

export interface ScheduledRec { task_name: string; queue: string; cron: string; description: string }
export interface LogRec { id: string; task_name: string; queue: string; executor: "relay" | "lineup"; job_type: "Scheduler" | "Task"; queued_by: string | null; status: "success" | "failed" | "running"; error: string | null; started_at: string; finished_at: string | null; duration_ms: number }

export const scheduledStore = createStore<ScheduledRec[]>(() => [
  { task_name: "filer.rescan_pending", queue: "maintenance", cron: "*/15 * * * *", description: "Re-scan uploads still waiting on antivirus." },
  { task_name: "crm.sync_deals", queue: "default", cron: "0 * * * *", description: "Pull deal stages from the CRM webhook buffer." },
  { task_name: "authn.prune_sessions", queue: "maintenance", cron: "0 3 * * *", description: "Delete sessions that expired more than 7 days ago." },
  { task_name: "filer.purge_deleted", queue: "maintenance", cron: "30 2 * * *", description: "Remove soft-deleted files past their retention." },
  { task_name: "admin.purge_trash", queue: "maintenance", cron: "45 2 * * *", description: "Permanently delete trash older than 30 days." },
  { task_name: "inventory.reorder_report", queue: "reports", cron: "0 9 * * 1-5", description: "Email warehouses the items below reorder level." },
  { task_name: "admin.prune_data_jobs", queue: "maintenance", cron: "0 4 * * 0", description: "Drop import/export logs older than 90 days." },
  { task_name: "hr.accrue_leave", queue: "default", cron: "0 1 1 * *", description: "Credit monthly leave to every active employee." },
  { task_name: "payroll.close_month", queue: "reports", cron: "0 18 28 * *", description: "Lock the month's payroll and generate payslips." },
] as ScheduledRec[]);

const TRACE = (task: string, msg: string) => `Traceback (most recent call last):\n  File "lineup/worker.py", line 212, in run_job\n    result = await fn(**kwargs)\n  File "${task.split(".")[0]}/tasks.py", line 48, in ${task.split(".")[1]}\n    ${msg.split(":")[0].includes("Timeout") ? "await db.execute(stmt)" : "raise TaskError(msg)"}\n${msg}`;
export const logStore = createStore<LogRec[]>(() => {
  const out: LogRec[] = [];
  const r = rng(808);
  const sched = scheduledStore.get();
  const every: Record<string, number> = { "filer.rescan_pending": 15, "crm.sync_deals": 60, "authn.prune_sessions": 1440, "filer.purge_deleted": 1440, "admin.purge_trash": 1440, "inventory.reorder_report": 1440, "admin.prune_data_jobs": 10080, "hr.accrue_leave": 43200, "payroll.close_month": 43200 };
  for (const s of sched) {
    const step = every[s.task_name];
    const n = Math.min(step < 60 ? 14 : step < 1440 ? 8 : step < 10080 ? 5 : 2, Math.ceil((60 * 24 * 14) / step));
    for (let k = 0; k < n; k++) {
      const start = 7 + k * step + Math.floor(r() * 3);
      const fail = (s.task_name === "payroll.close_month" && k === 0) || (s.task_name === "crm.sync_deals" && k === 2) || (s.task_name === "filer.rescan_pending" && k === 5);
      const dur = Math.floor((s.task_name.includes("report") || s.task_name.includes("close") ? 8000 : 300) + r() * (s.task_name.includes("close") ? 90000 : 4000));
      const error = !fail ? null : s.task_name === "payroll.close_month" ? "payroll.errors.PeriodLocked: November 2026 is already locked by Priya Raman — unlock it before closing again." : s.task_name === "crm.sync_deals" ? "httpx.ConnectTimeout: crm-webhooks.internal:443 did not answer within 10s" : "filer.errors.ScannerUnavailable: clamd socket /run/clamav/clamd.ctl refused the connection";
      out.push({ id: uid("run"), task_name: s.task_name, queue: s.queue, executor: s.queue === "reports" ? "lineup" : r() < 0.2 ? "relay" : "lineup", job_type: "Scheduler", queued_by: null, status: fail ? "failed" : "success", error: error && TRACE(s.task_name, error), started_at: at(start), finished_at: new Date(T - start * 60000 + dur).toISOString(), duration_ms: dur });
    }
  }
  const manual: [string, string, number, boolean][] = [["admin.rebuild_search_index", "default", 50, false], ["hr.recalculate_balances", "default", 180, false], ["filer.rescan_pending", "maintenance", 300, false], ["crm.dedupe_customers", "default", 60 * 30, true]];
  for (const [task, queue, min, fail] of manual) {
    const dur = Math.floor(1500 + r() * 20000);
    out.push({ id: uid("run"), task_name: task, queue, executor: "lineup", job_type: "Task", queued_by: ADMINS[Math.floor(r() * 5)], status: fail ? "failed" : "success", error: fail ? TRACE(task, "psycopg.errors.QueryCanceled: canceling statement due to statement timeout (30000 ms)") : null, started_at: at(min), finished_at: new Date(T - min * 60000 + dur).toISOString(), duration_ms: dur });
  }
  out.sort((a, b) => b.started_at.localeCompare(a.started_at));
  return out;
});

/* ================= settings ================= */

export interface SettingRec {
  key: string;
  type: "int" | "float" | "bool" | "str";
  value: string | null;
  default: number | boolean | string | null;
  doc: string;
  code_doc: string;
  doc_by: string | null;
  doc_at: string | null;
  operator_only: boolean;
  secret?: boolean;
  unit?: string;
  updated_by?: string | null;
  updated_at?: string | null;
}
const S = (key: string, type: SettingRec["type"], def: SettingRec["default"], value: string | null, doc: string, extra: Partial<SettingRec> = {}): SettingRec => ({ key, type, default: def, value, doc, code_doc: doc, doc_by: null, doc_at: null, operator_only: false, updated_by: value !== null ? ADMINS[0] : null, updated_at: value !== null ? at(60 * 24 * 12) : null, ...extra });
export const settingsStore = createStore<SettingRec[]>(() => [
  S("admin_title", "str", "ARC Admin", "Acme HQ", "Name shown in the sidebar, the browser tab and sign-in emails."),
  S("admin_environment", "str", "development", "production", "Label for this instance. “production” turns the environment dot red everywhere."),
  S("admin_rows_page_size", "int", 50, null, "Rows fetched per page in Data Browser and every list.", { unit: "rows" }),
  S("admin_trash_retention_days", "int", 30, null, "How long deleted rows stay restorable before admin.purge_trash removes them.", { unit: "days" }),
  S("admin_data_job_retention_days", "int", 90, null, "Import/export logs older than this are pruned weekly.", { unit: "days" }),
  S("authn_session_ttl_hours", "int", 168, "72", "How long a browser session lasts without activity.", { unit: "hours", updated_by: ADMINS[0], doc: "How long a browser session lasts without activity. We shortened it after the November security review.", doc_by: ADMINS[0], doc_at: at(60 * 24 * 20) }),
  S("authn_max_sessions_per_user", "int", 10, "5", "Oldest session is revoked when a user signs in past this. A user's own Max sessions overrides it.", { unit: "sessions" }),
  S("authn_password_min_length", "int", 12, null, "Minimum length for new passwords.", { unit: "characters" }),
  S("authn_lockout_threshold", "int", 5, null, "Failed sign-ins in a row before the account is locked.", { unit: "attempts" }),
  S("authn_lockout_minutes", "int", 15, "30", "How long a locked account stays locked.", { unit: "minutes" }),
  S("authn_jwt_secret", "str", null, "set", "Signs session tokens. Rotating it signs everyone out.", { operator_only: true, secret: true }),
  S("authn_allow_api_keys", "bool", true, null, "Turn off to reject every access key at once without revoking them."),
  S("relay_rate_limit_per_minute", "int", 600, "1200", "Requests per minute per session or key before 429.", { unit: "requests" }),
  S("relay_cors_origins", "str", "", "https://intranet.acme.example", "Comma-separated origins allowed to call the API from a browser."),
  S("relay_debug", "bool", false, null, "Verbose errors with tracebacks in API responses. Never on in production.", { operator_only: true }),
  S("lineup_workers", "int", 4, "8", "Worker processes per node.", { operator_only: true, unit: "processes" }),
  S("lineup_default_queue", "str", "default", null, "Queue for tasks that don't name one."),
  S("lineup_job_log_retention_days", "int", 30, null, "Execution log entries older than this are deleted.", { unit: "days" }),
  S("pgdb_statement_timeout_ms", "int", 30000, null, "Queries running longer than this are cancelled.", { unit: "ms" }),
  S("pgdb_pool_size", "int", 10, "20", "Connections per process.", { operator_only: true, unit: "connections" }),
  S("filer_max_upload_bytes", "int", 26214400, null, "Largest file a single upload may be.", { unit: "bytes" }),
  S("filer_scan_public", "bool", true, null, "Scan public uploads with antivirus before serving them."),
  S("filer_purge_after_days", "int", 30, null, "Soft-deleted files are removed from storage after this.", { unit: "days" }),
  S("hr_default_currency", "str", "INR", null, "Currency for new salary values."),
  S("hr_fiscal_year_start", "str", "04-01", null, "MM-DD the leave year starts on."),
]);
export const settingGroup = (key: string) => key.split("_")[0];
export const effectiveValue = (s: SettingRec): string => (s.value ?? (s.default === null ? "" : String(s.default)));
export function setSetting(key: string, patch: Partial<SettingRec>) {
  settingsStore.set((xs) => xs.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const s = settingsStore.get().find((x) => x.key === key);
  if (!s || !("value" in patch)) return;
  const v = effectiveValue(s);
  if (key === "filer_max_upload_bytes") filerSettingsStore.set((f) => ({ ...f, max_upload_mb: Math.max(1, Math.round(Number(v) / 1048576)) }));
  if (key === "filer_scan_public") filerSettingsStore.set((f) => ({ ...f, scan_public: v === "true" }));
  if (key === "filer_purge_after_days") filerSettingsStore.set((f) => ({ ...f, purge_after_days: Number(v) }));
}

/** The File Manager edits the same filer_* keys the Settings page lists raw. */
export function saveFilerSettings(next: FilerSettings) {
  filerSettingsStore.set(next);
  const raw: Record<string, string> = { filer_max_upload_bytes: String(next.max_upload_mb * 1048576), filer_scan_public: String(next.scan_public), filer_purge_after_days: String(next.purge_after_days) };
  settingsStore.set((xs) => xs.map((s) => {
    const v = raw[s.key];
    if (v === undefined || v === effectiveValue(s)) return s;
    return { ...s, value: v === String(s.default) ? null : v, updated_by: CURRENT_USER.name, updated_at: NOW.toISOString() };
  }));
}

export { emailOf };
