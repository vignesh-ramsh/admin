import { useSyncExternalStore } from "react";
import { ADMINS, emailOf } from "./db";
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
let seq = 0;
export const uid = (p = "id") => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}`;

/* ================= navigation hand-off ================= */

/** A page that links to a record of another page leaves its id here; the target page opens it. */
export const focusStore = createStore<{ kind: "user" | "role" | "key" | "run"; id: string } | null>(() => null);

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
}

export { emailOf };
