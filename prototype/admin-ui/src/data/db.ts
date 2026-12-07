import type { SchemaField } from "@engine/api/types";
import { SCHEMA_FILES, type SchemaFile } from "./schemas";
import { physicalName } from "../lib/fieldTypes";

/* Deterministic sample rows for every sample table — same seed, same
   data on every load, so screenshots and demos are reproducible. */

export type Row = Record<string, unknown> & { id: string };

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function rowId(table: string, i: number): string {
  const r = rng(hashStr(table) + i * 7919);
  let hex = "";
  for (let k = 0; k < 32; k++) hex += Math.floor(r() * 16).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const FIRST = ["Aarav", "Priya", "Marcus", "Aisha", "Diego", "Sana", "Liam", "Mei", "Kofi", "Elena", "Rohan", "Fatima", "Noah", "Yuki", "Arjun", "Chloe", "Omar", "Isabel", "Kenji", "Zara", "Lucas", "Ananya", "Mateo", "Hana", "Vikram", "Grace", "Tariq", "Sofia", "Ravi", "Amara", "Daniel", "Nisha", "Ethan", "Leila", "Samuel", "Ines", "Karthik", "Maya", "Jonas", "Divya"];
const LAST = ["Raman", "Lee", "Khan", "Alvarez", "Iqbal", "Okafor", "Chen", "Nair", "Rossi", "Mensah", "Patel", "Haddad", "Tanaka", "Silva", "Kapoor", "Novak", "Mehta", "Garcia", "Sato", "Ahmed", "Fischer", "Reddy", "Moreau", "Kim", "Iyer", "Costa", "Brennan", "Das", "Varga", "Osei"];
export const DEPARTMENTS: [string, string][] = [["ENG", "Engineering"], ["PRD", "Product"], ["DES", "Design"], ["SAL", "Sales"], ["MKT", "Marketing"], ["FIN", "Finance"], ["PPL", "People Ops"], ["CS", "Customer Success"], ["LEG", "Legal"], ["IT", "IT"], ["SEC", "Security"], ["DAT", "Data"], ["OPS", "Operations"], ["PRC", "Procurement"], ["FAC", "Facilities"], ["RND", "Research"], ["SUP", "Support"], ["QA", "Quality"]];
const COMPANIES = ["Northwind Traders", "Bluepeak Labs", "Kestrel Logistics", "Orchid Health", "Ferrum Works", "Lumen Retail", "Quantra Finance", "Tidewater Foods", "Granite Systems", "Saffron Textiles", "Helix Biotech", "Arcadia Motors", "Pinecrest Energy", "Corvid Security", "Meridian Air", "Summit Analytics", "Riverbend Paper", "Atlas Freight", "Juniper Studio", "Vantage Media"];
const PRODUCTS = ["Edge Router X2", "Rack Shelf 1U", "NVMe Drive 2TB", "Patch Cable Cat6", "Dock Station Pro", "PoE Switch 24", "Backup Suite", "Firewall Lite", "Thin Client T4", "UPS 1500VA", "Fiber Module SFP+", "Monitor Arm Duo"];
const CITIES = ["Bengaluru", "Pune", "Chennai", "Austin", "Dublin", "Singapore"];
const SKILLS = ["python", "postgres", "react", "typescript", "go", "figma", "sql", "kubernetes", "excel", "negotiation", "rust", "terraform"];
const NOTES = ["Prefers async standups.", "Mentor for the 2026 intern cohort.", "Relocated from the Pune office.", "Certified first-aider.", "On the incident on-call rota.", null, null, null];
const HOLIDAYS: [string, string, string][] = [["2026-01-01", "New Year's Day", "All"], ["2026-01-26", "Republic Day", "IN"], ["2026-03-04", "Holi", "IN"], ["2026-04-03", "Good Friday", "EU"], ["2026-05-01", "Labour Day", "All"], ["2026-05-25", "Memorial Day", "US"], ["2026-07-04", "Independence Day", "US"], ["2026-08-15", "Independence Day", "IN"], ["2026-09-07", "Labor Day", "US"], ["2026-10-02", "Gandhi Jayanti", "IN"], ["2026-11-08", "Diwali", "IN"], ["2026-11-26", "Thanksgiving", "US"], ["2026-12-25", "Christmas Day", "All"], ["2026-12-31", "Year End", "All"]];

export const ADMINS = ["Priya Raman", "Marcus Lee", "Aisha Khan", "Diego Alvarez", "Alex Morgan"];
export const CURRENT_USER = { name: "Alex Morgan", email: "alex.morgan@example.com" };

const COUNTS: Record<string, number> = {
  employee: 248, department: 18, emergency_contact: 312, leave_request: 164, holiday: 14,
  customer: 96, deal: 182, product: 72, warehouse: 6, stock_move: 210,
  _users: 26, _roles: 6, _sessions: 48, _files: 40,
};

export const SCHEMAS = SCHEMA_FILES.filter((s) => s.kind === "schemas");
export function schemaByStem(stem: string): SchemaFile | undefined {
  return SCHEMAS.find((s) => s.name === stem);
}
export function tableOf(s: SchemaFile): string {
  return s.name.startsWith("_") ? s.name : physicalName(s.name);
}

const pick = <T,>(r: () => number, arr: readonly T[]) => arr[Math.floor(r() * arr.length)];
/** Earlier options are likelier — real data is rarely uniform. */
const weighted = <T,>(r: () => number, arr: readonly T[]) => arr[Math.min(arr.length - 1, Math.floor(Math.pow(r(), 1.8) * arr.length))];
const pad = (v: number, w: number) => String(v).padStart(w, "0");
const day = (y: number, m: number, d: number) => `${y}-${pad(m, 2)}-${pad(d, 2)}`;
const NOW = new Date("2026-12-06T10:30:00Z").getTime();

function dateBetween(r: () => number, fromYear: number, toYear: number) {
  const y = fromYear + Math.floor(r() * (toYear - fromYear + 1));
  return day(y, 1 + Math.floor(r() * 12), 1 + Math.floor(r() * 28));
}
function recent(r: () => number, days: number) {
  return new Date(NOW - Math.floor(r() * days * 86400000)).toISOString();
}
function nameAt(i: number) {
  return `${FIRST[(i * 7) % FIRST.length]} ${LAST[(i * 11 + Math.floor(i / FIRST.length)) % LAST.length]}`;
}
/** _users row k — the five console admins come first, so the person
 *  signed in (Alex Morgan) is a real user everywhere. */
export function userNameAt(k: number) {
  return k < ADMINS.length ? ADMINS[k] : nameAt(k + 3);
}
export function emailOf(name: string, domain = "example.com") {
  return name.toLowerCase().replace(/[^a-z ]/g, "").replace(" ", ".") + "@" + domain;
}

/** Rows past the seeded list (trash snapshots) get departments that no longer exist. */
const FORMER_DEPTS: [string, string][] = [["TRV", "Travel Desk"], ["EVT", "Events"], ["PRT", "Partnerships"]];
const deptAt = (i: number) => DEPARTMENTS[i] ?? FORMER_DEPTS[(i - DEPARTMENTS.length) % FORMER_DEPTS.length];

function valueFor(table: string, f: SchemaField, i: number, r: () => number, row: Row): unknown {
  const nm = f.name;
  if (f.type === "TABLE") return null;
  if (f.type === "REFERENCE") {
    const target = schemaByStem(f.target ?? "");
    if (!target) return null;
    const tt = tableOf(target);
    if (nm === "department") return rowId(tt, i % 3 === 0 ? 0 : Math.floor(r() * COUNTS[tt]));
    if (nm === "manager" && i < 6) return null;
    if (!f.required && r() < 0.12) return null;
    return rowId(tt, Math.floor(r() * (COUNTS[tt] ?? 1)));
  }
  if (table === "_users" && i < ADMINS.length && nm === "status") return "Active";
  if (table === "_sessions" && nm === "expires_at") return new Date(NOW + (i % 8 === 6 ? -1 - r() * 9 : 0.2 + r() * 13) * 86400000).toISOString();
  if (table === "_sessions" && nm === "session_type") return i % 5 === 3 ? "api" : "browser";
  switch (nm) {
    case "employee_code": return `EMP-${1040 + i}`;
    case "full_name": return table === "_users" ? userNameAt(i) : nameAt(i);
    case "contact_name": return nameAt(i * 3 + 17);
    case "email": return emailOf(table === "_users" ? userNameAt(i) : nameAt(i));
    case "user_email": return emailOf(userNameAt(i < 10 ? i % 5 : Math.floor(r() * 26)));
    case "contact_email": return `ap@${COMPANIES[i % COMPANIES.length].toLowerCase().split(" ")[0]}.example`;
    case "phone": return r() < 0.5 ? `+1 555 01${pad(Math.floor(r() * 100), 2)}` : `+91 98${pad(Math.floor(r() * 1e8), 8)}`;
    case "code": return table === "department" ? deptAt(i)[0] : `WH-${CITIES[i % CITIES.length].slice(0, 3).toUpperCase()}`;
    case "name":
      if (table === "department") return deptAt(i)[1];
      if (table === "warehouse") return `${CITIES[i % CITIES.length]} DC`;
      if (table === "product") return `${PRODUCTS[i % PRODUCTS.length]}${i >= PRODUCTS.length ? ` v${Math.floor(i / PRODUCTS.length) + 1}` : ""}`;
      if (table === "_roles") return ["Superuser", "HR Admin", "Sales Ops", "Inventory Clerk", "Auditor", "Viewer"][i];
      return `Item ${i + 1}`;
    case "city": return CITIES[i % CITIES.length];
    case "cost_center": return `CC-${410 + i * 3}`;
    case "company": return `${COMPANIES[i % COMPANIES.length]}${i >= COMPANIES.length ? ` ${["Europe", "Asia", "Americas", "Labs"][Math.floor(i / COMPANIES.length) - 1] ?? ""}`.trimEnd() : ""}`;
    case "account_no": return `ACC-${pad(2001 + i, 5)}`;
    case "deal_no": return `D-26${pad(i + 1, 4)}`;
    case "request_no": return `LR-26-${pad(i + 1, 4)}`;
    case "move_no": return `MV-${pad(88001 + i, 6)}`;
    case "sku": return `SKU-${pad(4100 + i * 7, 5)}`;
    case "title":
      if (table === "holiday") return HOLIDAYS[i][1];
      return `${COMPANIES[Math.floor(r() * COMPANIES.length)].split(" ")[0]} ${pick(r, ["renewal", "expansion", "pilot", "migration", "support plan"])}`;
    case "holiday_date": return HOLIDAYS[i][0];
    case "region": return table === "holiday" ? HOLIDAYS[i][2] : weighted(r, f.options ?? []);
    case "joined_on": return dateBetween(r, 2016, 2026);
    case "since": return dateBetween(r, 2014, 2025);
    case "from_date": { const d = day(2026, 1 + Math.floor(r() * 12), 1 + Math.floor(r() * 24)); row.__from = d; return d; }
    case "to_date": { const from = new Date(String(row.__from)); const len = 1 + Math.floor(r() * 5); row.__len = len; return new Date(from.getTime() + (len - 1) * 86400000).toISOString().slice(0, 10); }
    case "days": return Number(row.__len ?? 1);
    case "close_date": return dateBetween(r, 2026, 2027);
    case "salary": {
      const cur = String(row.currency ?? "INR");
      const [lo, hi] = cur === "INR" ? [900000, 4800000] : cur === "USD" ? [70000, 240000] : [55000, 180000];
      return Math.round((lo + r() * (hi - lo)) / 1000) * 1000;
    }
    case "currency": return weighted(r, f.options ?? ["INR"]);
    case "budget": return Math.round(200000 + r() * 9800000);
    case "annual_revenue": return Math.round(1e6 + r() * 4.9e8);
    case "amount": return Math.round(4000 + r() * 396000);
    case "unit_price": return Math.round((9 + r() * 2400) * 100) / 100;
    case "probability": return 5 * (2 + Math.floor(r() * 18));
    case "stock_qty": return Math.floor(r() * 900);
    case "reorder_level": return 20 + 10 * Math.floor(r() * 8);
    case "capacity": return 2000 + 1000 * Math.floor(r() * 18);
    case "qty": return 1 + Math.floor(r() * 200);
    case "size": return Math.floor(2000 + r() * 24e6);
    case "skills": return [...new Set([pick(r, SKILLS), pick(r, SKILLS), pick(r, SKILLS)])];
    case "specs": return { weight_kg: Math.round(r() * 80) / 10, warranty_months: pick(r, [12, 24, 36]) };
    case "avatar": return r() < 0.55 ? `avatar-${pad(i + 1, 3)}.jpg` : null;
    case "filename": {
      const kind = pick(r, ["offer-letter", "invoice", "contract", "payslip", "id-proof", "photo", "stock-count", "price-list"]);
      const ext = kind === "photo" ? "png" : kind === "id-proof" ? pick(r, ["png", "pdf"]) : kind === "stock-count" || kind === "price-list" ? "xlsx" : "pdf";
      return `${kind}-${pad(i + 1, 3)}.${ext}`;
    }
    case "content_type": return null;
    case "notes": return pick(r, NOTES);
    case "reason": return pick(r, ["Family function", "Medical appointment", "Travel", "Rest and recovery", null]);
    case "description": return `${["Full access", "Manage people and leave", "Pipeline and accounts", "Stock and warehouses", "Read-only audit trail", "Read-only access"][i]}.`;
    case "ip_address": return `10.${Math.floor(r() * 255)}.${Math.floor(r() * 255)}.${Math.floor(r() * 255)}`;
    case "bank_account": return r() < 0.85 ? `${pad(Math.floor(r() * 1e6), 6)}${pad(Math.floor(r() * 1e6), 6)}` : null;
    case "ifsc_code": return r() < 0.85 ? `${pick(r, ["HDFC", "ICIC", "SBIN", "UTIB"])}0${pad(Math.floor(r() * 1e6), 6)}` : null;
    case "pan_number": return r() < 0.85 ? `${"ABCDEFGHJK"[i % 10]}${"PQRSTUVWXY"[(i * 3) % 10]}${"LMNOPQRSTU"[(i * 7) % 10]}P${"ABCDEFGHIJ"[(i * 5) % 10]}${pad(1000 + i * 13, 4)}${"KLMNOPQRST"[(i * 9) % 10]}` : null;
    case "is_remote": return r() < 0.32;
    case "is_primary": return r() < 0.4;
    case "optional": return r() < 0.3;
    case "active": return r() < 0.9;
  }
  switch (f.type) {
    case "SELECT": return f.required || r() > 0.06 ? weighted(r, f.options ?? []) : null;
    case "BOOLEAN": return r() < 0.5;
    case "DATE": return dateBetween(r, 2020, 2026);
    case "DATETIME": return recent(r, 40);
    case "INT": case "BIGINT": return Math.floor(r() * 1000);
    case "DECIMAL": case "FLOAT": return Math.round(r() * 100000) / 100;
    case "UUID": return row.id;
    case "STRING": return `${nm}-${i + 1}`;
    default: return null;
  }
}

/** A table's full field list: its schema file plus every patch on it. */
export function fieldsFor(s: SchemaFile, files: SchemaFile[] = SCHEMA_FILES): SchemaField[] {
  const patches = files.filter((p) => p.kind === "patches" && p.name === s.name);
  return [...s.content.fields, ...patches.flatMap((p) => p.content.fields.map((f) => ({ ...f, id: `${p.plugin}:${f.id}` })))];
}

const cache = new Map<string, Row[]>();

function makeRow(table: string, s: SchemaFile, i: number): Row {
  const r = rng(hashStr(table) * 31 + i);
  const created = recent(r, 900);
  const row: Row = { id: rowId(table, i) };
  // currency before salary — salary's range depends on it
  const ordered = fieldsFor(s).sort((a, b) => (a.name === "currency" ? -1 : b.name === "currency" ? 1 : 0));
  for (const f of ordered) row[f.name] = valueFor(table, f, i, r, row);
  delete row.__from;
  delete row.__len;
  // One upload ClamAV flagged and one still queued for scanning; the rest are clean.
  if (table === "_files") row.scan_status = i === 7 ? "Infected" : i === 12 ? "Pending" : "Clean";
  if (table === "_files") row.content_type = String(row.filename).endsWith(".png") ? "image/png" : String(row.filename).endsWith(".xlsx") ? "application/vnd.ms-excel" : "application/pdf";
  row.created_at = created;
  row.updated_at = new Date(Math.min(NOW, new Date(created).getTime() + r() * 200 * 86400000)).toISOString();
  row.created_by = pick(r, ADMINS);
  row.updated_by = pick(r, ADMINS);
  return row;
}

/** A row that was never in the table: index past COUNTS, same generator.
 *  Trash snapshots use these so they don't duplicate live rows. */
export function sampleRow(table: string, i: number): Row | null {
  const s = SCHEMAS.find((x) => tableOf(x) === table);
  return s ? makeRow(table, s, (COUNTS[table] ?? 20) + i) : null;
}

export function rowsOf(table: string): Row[] {
  const hit = cache.get(table);
  if (hit) return hit;
  const s = SCHEMAS.find((x) => tableOf(x) === table);
  if (!s) return [];
  const count = COUNTS[table] ?? 20;
  const out: Row[] = [];
  for (let i = 0; i < count; i++) out.push(makeRow(table, s, i));
  if (table === "employee") {
    const contacts = rowsOf("emergency_contact");
    contacts.forEach((c, k) => (c.__parent = out[k % out.length].id));
    for (const e of out) e.emergency_contacts = contacts.filter((c) => c.__parent === e.id).length;
  }
  cache.set(table, out);
  return out;
}

export function rowCount(table: string): number {
  return COUNTS[table] ?? rowsOf(table).length;
}

/** Display label for a REFERENCE value: the target row's target_field. */
export function refLabel(f: Pick<SchemaField, "target" | "target_field">, id: unknown): string | null {
  if (!id) return null;
  const target = schemaByStem(f.target ?? "");
  if (!target) return String(id);
  const row = rowsOf(tableOf(target)).find((x) => x.id === id);
  if (!row) return String(id).slice(0, 8);
  const key = f.target_field || target.content.fields.find((x) => x.unique)?.name || "id";
  return String(row[key] ?? row.id);
}

export interface AuditEntry {
  id: string;
  at: string;
  by: string;
  action: "created" | "updated";
  changes: { field: string; before: unknown; after: unknown }[];
}

/** Plausible audit trail for a row (only on audited tables). */
export function auditTrail(table: string, row: Row): AuditEntry[] {
  const r = rng(hashStr(row.id));
  const s = SCHEMAS.find((x) => tableOf(x) === table);
  const fields = (s?.content.fields ?? []).filter((f) => ["SELECT", "DECIMAL", "BOOLEAN", "STRING", "DATE"].includes(f.type) && !f.unique);
  const entries: AuditEntry[] = [];
  const n = 2 + Math.floor(r() * 4);
  let t = new Date(String(row.updated_at)).getTime();
  for (let k = 0; k < n; k++) {
    const touched = [...new Set([pick(r, fields), pick(r, fields)])].filter(Boolean);
    entries.push({
      id: `${row.id}-${k}`,
      at: new Date(t).toISOString(),
      by: pick(r, ADMINS),
      action: "updated",
      changes: touched.map((f) => {
        const after = k === 0 ? row[f.name] : valueFor(table, f, Math.floor(r() * 50), r, { ...row });
        let before = valueFor(table, f, Math.floor(r() * 50), r, { ...row });
        if (f.type === "BOOLEAN") before = !after;
        if (JSON.stringify(before) === JSON.stringify(after) && f.options?.length) before = f.options.find((o) => o !== after) ?? before;
        return { field: f.name, before, after };
      }),
    });
    t -= (1 + r() * 40) * 86400000;
  }
  entries.push({ id: `${row.id}-c`, at: String(row.created_at), by: String(row.created_by), action: "created", changes: [] });
  return entries;
}
