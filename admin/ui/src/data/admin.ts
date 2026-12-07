import { useSyncExternalStore } from "react";
import { ADMINS, CURRENT_USER, emailOf, rng, sampleRow, type Row } from "./db";
import { getRows, setRows } from "../pages/data/model";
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

/* ================= roles & users ================= */

export interface RoleRec { id: string; name: string; description: string | null; builtIn: boolean }
export const rolesStore = createStore<RoleRec[]>(() =>
  getRows("_roles").map((r) => ({ id: r.id, name: String(r.name), description: (r.description as string) ?? null, builtIn: r.name === "Superuser" })),
);

export type UserStatus = "Active" | "Inactive" | "Locked";
export interface UserRec {
  id: string;
  email: string;
  username: string | null;
  full_name: string | null;
  status: UserStatus;
  has_roles: string[];
  max_sessions: number | null;
  allowed_ips: string[];
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
  created_by: string | null;
}

const ADMIN_ROLES = [["Superuser", "Auditor"], ["HR Admin", "Auditor"], ["Sales Ops"], ["Inventory Clerk"], ["Superuser", "HR Admin", "Sales Ops"]];
const OTHER_ROLES = ["HR Admin", "Sales Ops", "Inventory Clerk", "Viewer", "Auditor", "Viewer"];

export const usersStore = createStore<UserRec[]>(() =>
  getRows("_users").map((row, i) => {
    const r = rng(9001 + i * 31);
    const name = String(row.full_name ?? "");
    const status = (row.status as UserStatus) ?? "Active";
    const roles = i < ADMIN_ROLES.length ? ADMIN_ROLES[i] : r() < 0.1 ? [] : r() < 0.18 ? [OTHER_ROLES[i % 6], "Auditor"].filter((x, k, a) => a.indexOf(x) === k) : [OTHER_ROLES[i % 6]];
    return {
      id: row.id,
      email: String(row.email),
      username: i % 3 === 2 ? null : name.toLowerCase().replace(/[^a-z ]/g, "").replace(" ", "."),
      full_name: name || null,
      status,
      has_roles: roles,
      max_sessions: i % 7 === 3 ? 3 : null,
      allowed_ips: i % 9 === 2 ? ["10.20.0.0/16", "192.168.4.12"] : [],
      locked_until: status === "Locked" ? new Date(T + (1 + Math.floor(r() * 40)) * 3600000).toISOString() : null,
      last_login_at: CURRENT_USER.email === row.email ? at(2) : status === "Inactive" ? at(60 * 24 * (40 + Math.floor(r() * 200))) : r() < 0.08 ? null : at(Math.floor(r() * 60 * 24 * 12)),
      created_at: String(row.created_at),
      created_by: i < ADMINS.length ? null : String(row.created_by ?? ADMINS[0]),
    };
  }),
);

/** Keep the _users table in the Data Browser in step with this screen. */
export function updateUser(id: string, patch: Partial<UserRec>) {
  usersStore.set((us) => us.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  const row: Partial<Row> = {};
  if ("email" in patch) row.email = patch.email;
  if ("full_name" in patch) row.full_name = patch.full_name;
  if ("status" in patch) row.status = patch.status;
  if (Object.keys(row).length) setRows("_users", getRows("_users").map((x) => (x.id === id ? { ...x, ...row, updated_at: NOW.toISOString(), updated_by: CURRENT_USER.name } : x)));
}
export function addUser(u: UserRec) {
  usersStore.set((us) => [u, ...us]);
  setRows("_users", [{ id: u.id, email: u.email, full_name: u.full_name, status: u.status, last_login_at: null, created_at: u.created_at, created_by: CURRENT_USER.name, updated_at: u.created_at, updated_by: CURRENT_USER.name }, ...getRows("_users")]);
}
export const currentUser = () => usersStore.get().find((u) => u.email === CURRENT_USER.email)!;
export const userByEmail = (email: string) => usersStore.get().find((u) => u.email === email);
export const displayName = (u: Pick<UserRec, "full_name" | "email"> | undefined) => u?.full_name || u?.email || "Unknown";

/** Another screen asked to open a specific user, role or key. */
export const focusStore = createStore<{ kind: "user" | "role" | "key" | "job" | "run"; id: string } | null>(() => null);

/* ================= sessions ================= */

export interface SessionRec {
  id: string;
  user: string;
  email: string;
  session_type: "browser" | "api";
  ip_address: string | null;
  created_at: string;
  last_seen_at: string | null;
  expires_at: string;
  revoked_at: string | null;
  current?: boolean;
}

export const sessionsStore = createStore<SessionRec[]>(() => {
  const users = usersStore.get();
  return getRows("_sessions").map((row, i) => {
    const r = rng(7001 + i * 17);
    const email = String(row.user_email);
    const u = users.find((x) => x.email === email);
    const expired = new Date(String(row.expires_at)).getTime() < T;
    const current = i === 4;
    return {
      id: row.id,
      user: u?.id ?? "",
      email,
      session_type: (row.session_type as "browser" | "api") ?? "browser",
      ip_address: (row.ip_address as string) ?? null,
      created_at: at(60 * 24 * (1 + Math.floor(r() * 12))),
      last_seen_at: current ? at(0) : expired ? at(60 * 24 * (2 + Math.floor(r() * 10))) : at(Math.floor(r() * 60 * 30)),
      expires_at: String(row.expires_at),
      revoked_at: !current && !expired && i % 8 === 7 ? at(60 * (3 + Math.floor(r() * 90))) : null,
      current,
    };
  });
});
export type SessionState = "active" | "expired" | "revoked";
export const sessionState = (s: SessionRec): SessionState => (s.revoked_at ? "revoked" : new Date(s.expires_at).getTime() < T ? "expired" : "active");
export function revokeSessions(ids: string[]) {
  sessionsStore.set((ss) => ss.map((s) => (ids.includes(s.id) && !s.revoked_at ? { ...s, revoked_at: NOW.toISOString() } : s)));
}

/* ================= access keys ================= */

export interface AccessKeyRec {
  id: string;
  user: string;
  key_prefix: string;
  label: string | null;
  scopes: string[];
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
}
export const keysStore = createStore<AccessKeyRec[]>(() => {
  const users = usersStore.get();
  const r = rng(4242);
  const days = (d: number) => new Date(T + d * 86400000).toISOString();
  const k = (owner: number, label: string, scopes: string[], created: number, expires: number | null, used: number | null, revoked: number | null): AccessKeyRec => ({
    id: uid("key"), user: users[owner].id, key_prefix: keyPrefix(r), label, scopes, created_at: at(created * 1440), expires_at: expires === null ? null : days(expires), last_used_at: used === null ? null : at(used), revoked_at: revoked === null ? null : at(revoked * 1440),
  });
  return [
    k(4, "CI deploy", ["HR Admin", "Sales Ops"], 120, 245, 12, null),
    k(1, "Nightly payroll export", ["HR Admin"], 210, 9, 60 * 9, null),
    k(2, "Salesforce sync", ["Sales Ops"], 64, 300, 3, null),
    k(3, "Warehouse scanners", ["Inventory Clerk"], 40, 325, 1, null),
    k(1, "Audit notebook", ["Auditor"], 30, null, 60 * 24 * 6, null),
    k(0, "Grafana", ["Auditor"], 300, 65, 5, null),
    k(4, "Local dev", ["Sales Ops"], 14, 16, 60 * 26, null),
    k(2, "Old Zapier hook", ["Sales Ops"], 400, 20, 60 * 24 * 90, 33),
    k(0, "Backup script (2025)", ["Auditor"], 500, -40, 60 * 24 * 41, null),
  ];
});
const URLSAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const keyPrefix = (r: () => number) => "ak_" + Array.from({ length: 9 }, () => URLSAFE[Math.floor(r() * 64)]).join("");
/** Same shape authn mints: "ak_" + 43 url-safe chars; the first 12 are the stored prefix. */
export function mintKey(): { raw: string; prefix: string } {
  const a = new Uint32Array(43);
  crypto.getRandomValues(a);
  const raw = "ak_" + Array.from(a, (x) => URLSAFE[x % 64]).join("");
  return { raw, prefix: raw.slice(0, 12) };
}
export type KeyState = "active" | "expiring" | "expired" | "revoked";
export function keyState(k: AccessKeyRec): KeyState {
  if (k.revoked_at) return "revoked";
  if (!k.expires_at) return "active";
  const left = new Date(k.expires_at).getTime() - T;
  return left < 0 ? "expired" : left < 14 * 86400000 ? "expiring" : "active";
}

/* ================= data jobs ================= */

export type JobStatus = "Queued" | "PendingReview" | "Running" | "Completed" | "CompletedWithErrors" | "Failed";
export interface RowError { row_number: number; error: string; raw: Record<string, string> }
export interface DataJobRec {
  id: string;
  table: string;
  direction: "Import" | "Export";
  status: JobStatus;
  file: string | null;
  import_type?: "insert" | "update" | "upsert";
  on_error?: "abort" | "skip";
  match_on?: string[];
  mapping?: Record<string, string>;
  format?: "csv" | "xlsx";
  fields?: string[];
  filters?: Record<string, unknown> | null;
  total: number | null;
  processed: number;
  failed: number;
  started_at: string | null;
  finished_at: string | null;
  created_by: string;
  error: string | null;
  errors: RowError[];
}

export const jobsStore = createStore<DataJobRec[]>(() => {
  const j = (p: Partial<DataJobRec> & Pick<DataJobRec, "table" | "direction" | "status">, startedMin: number | null, durSec: number): DataJobRec => ({
    id: uid("job"), file: null, total: null, processed: 0, failed: 0, created_by: ADMINS[0], error: null, errors: [],
    started_at: startedMin === null ? null : at(startedMin), finished_at: startedMin === null || p.status === "Running" || p.status === "Queued" ? null : new Date(T - startedMin * 60000 + durSec * 1000).toISOString(), ...p,
  });
  const errs: RowError[] = [
    { row_number: 14, error: "email: “ap@quantra” is not a valid email address", raw: { company: "Quantra Finance", email: "ap@quantra", owner: "Diego Alvarez" } },
    { row_number: 57, error: "owner: no user called “Sam Rivera” — reference not found", raw: { company: "Helix Biotech", email: "ap@helix.example", owner: "Sam Rivera" } },
    { row_number: 58, error: "company: value is required", raw: { company: "", email: "ops@pinecrest.example", owner: "Aisha Khan" } },
    { row_number: 203, error: "customer_code: “CUS-0091” already exists (unique)", raw: { company: "Atlas Freight", email: "ap@atlas.example", customer_code: "CUS-0091" } },
  ];
  return [
    j({ table: "customer", direction: "Import", status: "Running", file: "customers-q4.csv", import_type: "upsert", on_error: "skip", match_on: ["customer_code"], mapping: { "Customer code": "customer_code", Company: "company", "AP email": "email", Owner: "owner" }, total: 1936, processed: 1240, created_by: ADMINS[2] }, 3, 0),
    j({ table: "employee", direction: "Export", status: "Queued", format: "xlsx", fields: ["employee_code", "full_name", "department", "status", "joined_on"], filters: { status: { eq: "Active" } }, created_by: ADMINS[1] }, null, 0),
    j({ table: "deal", direction: "Import", status: "CompletedWithErrors", file: "deals-backfill.xlsx", import_type: "insert", on_error: "skip", mapping: { Title: "title", Customer: "customer", Stage: "stage", Amount: "amount", Owner: "owner" }, total: 186, processed: 186, failed: 4, errors: errs, created_by: ADMINS[2] }, 95, 41),
    j({ table: "leave_request", direction: "Export", status: "Completed", format: "csv", fields: ["employee", "from_date", "to_date", "leave_type", "status"], filters: { from_date: { gte: "2026-10-01" } }, total: 164, processed: 164, created_by: ADMINS[1] }, 60 * 5, 6),
    j({ table: "product", direction: "Import", status: "Failed", file: "price-list-dec.csv", import_type: "update", on_error: "abort", match_on: ["sku"], mapping: { SKU: "sku", Price: "unit_price" }, total: 72, processed: 18, error: "Aborted at row 19: unit_price “12,40” isn't a number. Nothing was written — imports that abort roll back.", created_by: ADMINS[3] }, 60 * 26, 3),
    j({ table: "employee", direction: "Import", status: "Completed", file: "new-joiners-nov.csv", import_type: "insert", on_error: "abort", mapping: { Code: "employee_code", Name: "full_name", Email: "email", Department: "department", "Joined on": "joined_on" }, total: 12, processed: 12, created_by: ADMINS[1] }, 60 * 24 * 3, 2),
    j({ table: "stock_move", direction: "Export", status: "Completed", format: "xlsx", fields: ["product", "warehouse", "quantity", "moved_at"], filters: null, total: 210, processed: 210, created_by: ADMINS[3] }, 60 * 24 * 4, 9),
    j({ table: "customer", direction: "Export", status: "Completed", format: "csv", fields: ["customer_code", "company", "email", "owner"], filters: null, total: 96, processed: 96, created_by: ADMINS[4] }, 60 * 24 * 9, 4),
    j({ table: "department", direction: "Import", status: "Completed", file: "departments.csv", import_type: "upsert", on_error: "abort", match_on: ["code"], mapping: { Code: "code", Name: "name" }, total: 18, processed: 18, created_by: ADMINS[0] }, 60 * 24 * 21, 1),
    j({ table: "deal", direction: "Export", status: "Failed", format: "xlsx", fields: ["title", "stage", "amount"], filters: { amount: { gt: 0 } }, total: null, processed: 0, error: "Storage “archive-s3” refused the upload: AccessDenied (403). Check the bucket policy, then retry.", created_by: ADMINS[2] }, 60 * 24 * 33, 2),
  ];
});

export const isLive = (s: JobStatus) => s === "Running" || s === "Queued";

/** Advance running jobs — called on an interval by whichever screen shows them. */
export function tickJobs() {
  const js = jobsStore.get();
  if (!js.some((j) => isLive(j.status))) return;
  jobsStore.set(js.map((j) => {
    if (j.status === "Queued" && !js.some((x) => x.status === "Running")) return { ...j, status: "Running", started_at: NOW.toISOString(), total: j.total ?? (getRows(j.table).length || 1) };
    if (j.status !== "Running" || j.total === null) return j;
    const processed = Math.min(j.total, j.processed + Math.max(1, Math.round(j.total * 0.035)));
    if (processed < j.total) return { ...j, processed };
    return { ...j, processed, status: j.failed ? "CompletedWithErrors" : "Completed", finished_at: NOW.toISOString() };
  }));
}
export function addJob(p: Partial<DataJobRec> & Pick<DataJobRec, "table" | "direction">) {
  const job: DataJobRec = { id: uid("job"), status: "Queued", file: null, total: null, processed: 0, failed: 0, started_at: null, finished_at: null, created_by: CURRENT_USER.name, error: null, errors: [], ...p };
  jobsStore.set((js) => [job, ...js]);
  return job;
}

/* ================= trash ================= */

export interface TrashRec { id: string; table: string; row: Row; deleted_by: string; deleted_at: string }
export const TRASH_DAYS = 30;
export const trashStore = createStore<TrashRec[]>(() => {
  const seed: [string, number, number, string][] = [
    ["employee", 0, 35, ADMINS[1]], ["deal", 0, 50, ADMINS[2]], ["deal", 1, 52, ADMINS[2]], ["stock_move", 0, 60 * 3, ADMINS[3]],
    ["customer", 0, 60 * 20, ADMINS[2]], ["leave_request", 0, 60 * 26, ADMINS[1]], ["leave_request", 1, 60 * 27, ADMINS[1]],
    ["product", 0, 60 * 24 * 3, ADMINS[3]], ["employee", 1, 60 * 24 * 4, ADMINS[0]], ["stock_move", 1, 60 * 24 * 6, ADMINS[3]],
    ["employee", 2, 60 * 24 * 12, ADMINS[1]], ["department", 0, 60 * 24 * 19, ADMINS[0]], ["customer", 1, 60 * 24 * 26, ADMINS[4]], ["product", 1, 60 * 24 * 28.5, ADMINS[3]],
  ];
  const recs = seed.flatMap(([table, k, min, by]) => {
    const row = sampleRow(table, k);
    return row ? [{ id: uid("tr"), table, row, deleted_by: by, deleted_at: at(min) }] : [];
  });
  // Two realistic snags for restore to catch: an employee whose department
  // was deleted too, and a product whose SKU has since been reused.
  const dept = recs.find((r) => r.table === "department");
  const emp = recs.filter((r) => r.table === "employee")[2];
  if (dept && emp) emp.row = { ...emp.row, department: dept.row.id };
  const prod = recs.filter((r) => r.table === "product")[1];
  const live = getRows("product")[4];
  if (prod && live) prod.row = { ...prod.row, sku: live.sku };
  return recs;
});
export function trashRows(table: string, rows: Row[]) {
  const recs = rows.map((row) => ({ id: uid("tr"), table, row, deleted_by: CURRENT_USER.name, deleted_at: NOW.toISOString() }));
  trashStore.set((t) => [...recs, ...t]);
  return recs.map((r) => r.id);
}
export function untrash(ids: string[]) {
  trashStore.set((t) => t.filter((x) => !ids.includes(x.id)));
}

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
