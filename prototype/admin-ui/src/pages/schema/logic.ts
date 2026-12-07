import type { SchemaField, SchemaFileContent } from "@engine/api/types";
import type { SchemaFile } from "../../data/schemas";
import { tableOf } from "../../data/db";
import { DEFAULT_LENGTH, isNumeric, nextFieldId, physicalName, sanitizeFieldName, sqlType, SYSTEM_FIELD_NAMES, typeMeta, usesDecimal, usesLength, usesOptions, usesReference } from "../../lib/fieldTypes";
import { getRows } from "../data/model";

/* ================= validation ================= */

export interface Issue {
  level: "error" | "warning";
  message: string;
  fieldId?: string;
  area?: "fields" | "indexes" | "flags";
}

export function validate(file: SchemaFile, all: SchemaFile[]): Issue[] {
  const out: Issue[] = [];
  const c = file.content;
  const isPatch = file.kind === "patches";
  const system = !!c.system;
  const stems = all.filter((f) => f.kind === "schemas").map((f) => f.name);
  const names = new Map<string, number>();
  const base = isPatch ? all.find((f) => f.kind === "schemas" && f.name === file.name)?.content.fields ?? [] : [];
  for (const f of [...base, ...c.fields]) names.set(f.name, (names.get(f.name) ?? 0) + 1);

  if (!c.fields.length) out.push({ level: "error", message: "Add at least one field.", area: "fields" });
  for (const f of c.fields) {
    const label = f.name || f.id;
    if (!f.name) out.push({ level: "error", message: `${f.id} needs a name.`, fieldId: f.id });
    else if (!/^[a-z][a-z0-9_]*$/.test(f.name)) out.push({ level: "error", message: `“${f.name}” must start with a letter (a–z, 0–9, _ only).`, fieldId: f.id });
    if (f.name && (names.get(f.name) ?? 0) > 1) out.push({ level: "error", message: `“${f.name}” is used twice${isPatch ? " (the base table has it)" : ""}.`, fieldId: f.id });
    if (!system && SYSTEM_FIELD_NAMES.includes(f.name)) out.push({ level: "error", message: `“${f.name}” is added automatically to every table.`, fieldId: f.id });
    if (usesOptions(f.type) && !(f.options ?? []).length) out.push({ level: "error", message: `${label}: a Select needs at least one option.`, fieldId: f.id });
    if (usesOptions(f.type) && f.default != null && f.default !== "" && !(f.options ?? []).includes(String(f.default))) out.push({ level: "error", message: `${label}: default “${f.default}” isn't one of the options.`, fieldId: f.id });
    if (usesOptions(f.type) && (f.options ?? []).some((o) => o.length > (f.length ?? 140))) out.push({ level: "error", message: `${label}: an option is longer than the max length ${f.length}.`, fieldId: f.id });
    if (usesReference(f.type)) {
      if (!f.target) out.push({ level: "error", message: `${label}: choose the table it points to.`, fieldId: f.id });
      else if (!stems.includes(f.target)) out.push({ level: "error", message: `${label}: there's no schema called “${f.target}”.`, fieldId: f.id });
      else if (f.type === "TABLE") {
        const t = all.find((x) => x.kind === "schemas" && x.name === f.target);
        if (t && !t.content.child) out.push({ level: "error", message: `${label}: ${f.target} isn't marked as a child table.`, fieldId: f.id });
      }
      if (f.type === "REFERENCE" && f.target && f.target_field) {
        const t = all.find((x) => x.kind === "schemas" && x.name === f.target);
        if (t && !t.content.fields.some((x) => x.name === f.target_field)) out.push({ level: "error", message: `${label}: ${f.target} has no field “${f.target_field}”.`, fieldId: f.id });
      }
    }
    if (usesDecimal(f.type)) {
      const p = f.precision ?? 12;
      const s = f.scale ?? 2;
      if (p < 1 || p > 38) out.push({ level: "error", message: `${label}: precision must be 1–38.`, fieldId: f.id });
      if (s < 0 || s > p) out.push({ level: "error", message: `${label}: scale can't exceed precision.`, fieldId: f.id });
    }
    if (usesLength(f.type) && f.length !== undefined && (f.length < 1 || f.length > 10485760)) out.push({ level: "error", message: `${label}: length must be at least 1.`, fieldId: f.id });
  }
  if (!isPatch && !system && !c.child && !c.fields.some((f) => f.unique) && !(c.unique_together ?? []).length)
    out.push({ level: "error", message: "Mark one field Unique (or add a Unique together group) so every row has a natural key.", area: "fields" });
  if (system && !c.fields.some((f) => f.primary_key)) out.push({ level: "warning", message: "System tables declare their own primary key — add a UUID id field.", area: "fields" });

  const fieldNames = new Set([...base, ...c.fields].map((f) => f.name));
  const checkGroups = (list: { key: string; fields: string[] }[] | undefined, what: string) => {
    const keys = new Set<string>();
    for (const g of list ?? []) {
      if (!g.key) out.push({ level: "error", message: `A ${what} needs a name.`, area: "indexes" });
      else if (keys.has(g.key)) out.push({ level: "error", message: `${what} name “${g.key}” is used twice.`, area: "indexes" });
      keys.add(g.key);
      if (!g.fields.length) out.push({ level: "error", message: `${g.key || what}: pick at least one field.`, area: "indexes" });
      const bad = g.fields.filter((x) => !fieldNames.has(x));
      if (bad.length) out.push({ level: "error", message: `${g.key || what}: unknown field ${bad.join(", ")}.`, area: "indexes" });
    }
  };
  checkGroups(c.index, "index");
  checkGroups(c.unique_together, "unique group");
  return out;
}

/* ================= migration plan ================= */

export interface PlanOp {
  kind: "create_table" | "add_column" | "drop_column" | "rename_column" | "alter_type" | "set_not_null" | "drop_not_null" | "add_unique" | "drop_unique" | "options" | "foreign_key" | "create_index" | "drop_index" | "audit" | "metadata";
  description: string;
  destructive: boolean;
  /** What the change does to the data that's actually there. */
  impact?: string;
  risk?: "fails" | "loses";
}

const empty = (v: unknown) => v === null || v === undefined || v === "";

function parses(type: string, v: unknown): boolean {
  if (empty(v)) return true;
  const s = String(v);
  if (type === "INT" || type === "BIGINT") return /^-?\d+$/.test(s);
  if (type === "FLOAT" || type === "DECIMAL") return !Number.isNaN(Number(s));
  if (type === "DATE") return /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (type === "DATETIME") return !Number.isNaN(new Date(s).getTime());
  if (type === "BOOLEAN") return typeof v === "boolean" || /^(true|false|0|1)$/i.test(s);
  if (type === "EMAIL") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  if (type === "JSON") return true;
  return true;
}
const WIDENING: Record<string, string[]> = { INT: ["BIGINT", "FLOAT", "DECIMAL"], BIGINT: ["DECIMAL"], STRING: ["TEXT"], EMAIL: ["STRING", "TEXT"], PHONE: ["STRING", "TEXT"], SELECT: ["STRING", "TEXT"], DATE: ["DATETIME"] };

export function plan(saved: SchemaFile | null, draft: SchemaFile, all: SchemaFile[]): PlanOp[] {
  const ops: PlanOp[] = [];
  const isPatch = draft.kind === "patches";
  const table = isPatch ? physicalName(draft.name) : tableOf(draft);
  const rows = getRows(table);
  const n = rows.length;
  const c = draft.content;

  if (!saved || !saved.applied) {
    if (isPatch) {
      for (const f of c.fields) if (f.type !== "TABLE") ops.push({ kind: "add_column", description: `Add ${table}.${f.name} ${sqlType(f)}${f.required ? " NOT NULL" : ""}`, destructive: false });
    } else {
      const cols = c.fields.filter((f) => f.type !== "TABLE").length;
      ops.push({ kind: "create_table", description: `Create table ${table} — ${cols} column${cols === 1 ? "" : "s"}${c.system ? "" : " + id, created/updated stamps"}`, destructive: false });
      if (c.audit) ops.push({ kind: "audit", description: `Create audit table _audit_${table}`, destructive: false });
      for (const ix of c.index ?? []) ops.push({ kind: "create_index", description: `Create index ${ix.key} on (${ix.fields.join(", ")})`, destructive: false });
      for (const u of c.unique_together ?? []) ops.push({ kind: "add_unique", description: `Add unique constraint ${u.key} on (${u.fields.join(", ")})`, destructive: false });
    }
    return ops;
  }

  const s = saved.content;
  const before = new Map(s.fields.map((f) => [f.id, f]));
  const after = new Map(c.fields.map((f) => [f.id, f]));
  const col = (f: SchemaField) => `${table}.${f.name}`;

  for (const f of c.fields) {
    const o = before.get(f.id);
    if (!o) {
      if (f.type === "TABLE") {
        ops.push({ kind: "foreign_key", description: `Link child table ${f.target} through ${f.name}`, destructive: false });
        continue;
      }
      const needsBackfill = f.required && f.default == null && n > 0;
      ops.push({
        kind: "add_column",
        description: `Add column ${col(f)} ${sqlType(f)}${f.required ? " NOT NULL" : ""}${f.default != null ? ` DEFAULT ${JSON.stringify(f.default)}` : ""}`,
        destructive: false,
        impact: needsBackfill ? `${n} existing rows have no value and no default — set a default or leave it optional.` : f.unique && n > 1 && f.default != null ? `A default on a Unique field gives ${n} rows the same value.` : undefined,
        risk: needsBackfill || (f.unique && n > 1 && f.default != null) ? "fails" : undefined,
      });
      if (f.unique) ops.push({ kind: "add_unique", description: `Add unique index on ${col(f)}`, destructive: false });
      continue;
    }
    if (o.name !== f.name) ops.push({ kind: "rename_column", description: `Rename column ${table}.${o.name} → ${f.name}`, destructive: false, impact: "Data is kept — the field id stays the same, so this is a rename, not drop + add." });
    if (o.type !== f.type) {
      const widening = WIDENING[o.type]?.includes(f.type);
      const bad = rows.filter((r) => !parses(f.type, r[o.name])).length;
      ops.push({
        kind: "alter_type",
        description: `Change ${col(f)} from ${sqlType(o)} to ${sqlType(f)}`,
        destructive: !widening,
        impact: widening ? "Widening change — every existing value fits." : bad ? `${bad} of ${n} rows hold values that won't convert to ${typeMeta(f.type).label}.` : `All ${n} current values convert cleanly, but the column is rewritten.`,
        risk: !widening && bad ? "fails" : undefined,
      });
    } else {
      if (usesLength(f.type) && (f.length ?? 140) !== (o.length ?? 140)) {
        const shrink = (f.length ?? 140) < (o.length ?? 140);
        const long = shrink ? rows.filter((r) => typeof r[f.name] === "string" && String(r[f.name]).length > (f.length ?? 140)).length : 0;
        ops.push({ kind: "alter_type", description: `Change ${col(f)} to ${sqlType(f)}`, destructive: shrink, impact: shrink ? (long ? `${long} values are longer than ${f.length} characters.` : "Shorter limit — current values all fit.") : undefined, risk: long ? "fails" : undefined });
      }
      if (usesDecimal(f.type) && (f.precision !== o.precision || f.scale !== o.scale)) ops.push({ kind: "alter_type", description: `Change ${col(f)} to ${sqlType(f)}`, destructive: (f.scale ?? 2) < (o.scale ?? 2) || (f.precision ?? 12) < (o.precision ?? 12), impact: (f.scale ?? 2) < (o.scale ?? 2) ? "Fewer decimal places — values are rounded." : undefined, risk: (f.scale ?? 2) < (o.scale ?? 2) ? "loses" : undefined });
      if (usesOptions(f.type) && JSON.stringify(f.options) !== JSON.stringify(o.options)) {
        const removed = (o.options ?? []).filter((x) => !(f.options ?? []).includes(x));
        const using = removed.length ? rows.filter((r) => removed.includes(String(r[f.name]))).length : 0;
        ops.push({ kind: "options", description: `Update ${f.name} options${removed.length ? ` — removes ${removed.map((x) => `“${x}”`).join(", ")}` : ""}`, destructive: false, impact: using ? `${using} rows use a removed option; they keep the old value until edited.` : undefined });
      }
      if (usesReference(f.type) && (f.target !== o.target)) ops.push({ kind: "foreign_key", description: `Point ${col(f)} at ${f.target} instead of ${o.target}`, destructive: true, impact: "Existing ids pointed at the old table and won't resolve.", risk: "loses" });
    }
    if (!o.required && f.required) {
      const blanks = rows.filter((r) => empty(r[o.name])).length;
      ops.push({ kind: "set_not_null", description: `Make ${col(f)} required (NOT NULL)`, destructive: false, impact: blanks ? `${blanks} of ${n} rows are empty — the migration will fail until they're filled.` : `All ${n} rows already have a value.`, risk: blanks ? "fails" : undefined });
    }
    if (o.required && !f.required) ops.push({ kind: "drop_not_null", description: `Make ${col(f)} optional`, destructive: false });
    if (!o.unique && f.unique) {
      const seen = new Map<string, number>();
      for (const r of rows) if (!empty(r[o.name])) seen.set(String(r[o.name]), (seen.get(String(r[o.name])) ?? 0) + 1);
      const dup = [...seen.values()].filter((v) => v > 1).reduce((a, b) => a + b, 0);
      ops.push({ kind: "add_unique", description: `Add unique index on ${col(f)}`, destructive: false, impact: dup ? `${dup} rows share a value with another row — the index can't be built yet.` : "Every current value is distinct.", risk: dup ? "fails" : undefined });
    }
    if (o.unique && !f.unique) ops.push({ kind: "drop_unique", description: `Drop unique index on ${col(f)}`, destructive: false });
  }
  for (const o of s.fields) {
    if (after.has(o.id)) continue;
    const filled = rows.filter((r) => !empty(r[o.name])).length;
    ops.push({ kind: "drop_column", description: o.type === "TABLE" ? `Unlink child table ${o.target}` : `Drop column ${table}.${o.name}`, destructive: true, impact: o.type === "TABLE" ? undefined : filled ? `${filled} rows have a value here; it will be gone.` : "The column is empty.", risk: filled ? "loses" : undefined });
  }

  if (!s.audit && c.audit) ops.push({ kind: "audit", description: `Create audit table _audit_${table}; start recording changes`, destructive: false });
  if (s.audit && !c.audit) ops.push({ kind: "audit", description: `Stop auditing ${table}`, destructive: false, impact: `_audit_${table} and its history are kept.` });

  const diffGroups = (a: { key: string; fields: string[] }[] = [], b: { key: string; fields: string[] }[] = [], add: PlanOp["kind"], drop: PlanOp["kind"], what: string) => {
    const A = new Map(a.map((x) => [x.key, x.fields.join(",")]));
    const B = new Map(b.map((x) => [x.key, x.fields.join(",")]));
    for (const [k, v] of B) if (A.get(k) !== v) ops.push({ kind: add, description: `${A.has(k) ? "Rebuild" : "Create"} ${what} ${k} on (${v.replace(/,/g, ", ")})`, destructive: false });
    for (const [k] of A) if (!B.has(k)) ops.push({ kind: drop, description: `Drop ${what} ${k}`, destructive: false });
  };
  diffGroups(s.index, c.index, "create_index", "drop_index", "index");
  diffGroups(s.unique_together, c.unique_together, "add_unique", "drop_unique", "unique constraint");

  const uiOnly =
    JSON.stringify(s.fields.map((f) => [f.id, f.group ?? null, f.list ?? true])) !== JSON.stringify(c.fields.filter((f) => before.has(f.id)).map((f) => [f.id, f.group ?? null, f.list ?? true])) ||
    s.fields.filter((f) => after.has(f.id)).map((f) => f.id).join() !== c.fields.filter((f) => before.has(f.id)).map((f) => f.id).join() ||
    !!s.child !== !!c.child;
  if (uiOnly) ops.push({ kind: "metadata", description: "Field order, groups or list visibility", destructive: false, impact: "Written to the schema file only — no database change." });
  void all;
  return ops;
}

/* ================= serialisation & diff ================= */

/** The file exactly as save_schema_file writes it. */
export function toDisk(file: SchemaFile): SchemaFileContent {
  const c = file.content;
  if (file.kind === "patches") return { fields: c.fields, ...(c.index?.length ? { index: c.index } : {}) };
  return {
    system: !!c.system,
    audit: !!c.audit,
    child: !!c.child,
    fields: c.fields,
    ...(c.index?.length ? { index: c.index } : {}),
    ...(c.unique_together?.length ? { unique_together: c.unique_together } : {}),
  };
}

export interface DiffLine {
  t: " " | "+" | "-" | "…";
  s: string;
}
export function lineDiff(a: string, b: string, context = 3): DiffLine[] {
  const A = a.split("\n");
  const B = b.split("\n");
  const m = A.length;
  const n = B.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const raw: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (A[i] === B[j]) { raw.push({ t: " ", s: A[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) raw.push({ t: "-", s: A[i++] });
    else raw.push({ t: "+", s: B[j++] });
  }
  while (i < m) raw.push({ t: "-", s: A[i++] });
  while (j < n) raw.push({ t: "+", s: B[j++] });
  const keep = raw.map((l, k) => l.t !== " " || raw.slice(Math.max(0, k - context), k + context + 1).some((x) => x.t !== " "));
  const out: DiffLine[] = [];
  raw.forEach((l, k) => {
    if (keep[k]) out.push(l);
    else if (out[out.length - 1]?.t !== "…") out.push({ t: "…", s: "" });
  });
  return out;
}

/* ================= quick add ================= */

const ALIASES: Record<string, string> = {
  s: "STRING", str: "STRING", string: "STRING", varchar: "STRING", text: "TEXT", long: "TEXT", longtext: "TEXT",
  email: "EMAIL", mail: "EMAIL", phone: "PHONE", tel: "PHONE", int: "INT", integer: "INT", bigint: "BIGINT",
  float: "FLOAT", double: "FLOAT", decimal: "DECIMAL", dec: "DECIMAL", money: "DECIMAL", numeric: "DECIMAL",
  bool: "BOOLEAN", boolean: "BOOLEAN", check: "BOOLEAN", checkbox: "BOOLEAN", date: "DATE", time: "TIME",
  datetime: "DATETIME", timestamp: "DATETIME", ts: "DATETIME", json: "JSON", select: "SELECT", enum: "SELECT", choice: "SELECT",
  ref: "REFERENCE", reference: "REFERENCE", link: "REFERENCE", fk: "REFERENCE", table: "TABLE", child: "TABLE",
  file: "FILE", files: "MULTIFILE", multifile: "MULTIFILE", uuid: "UUID",
};

/** Name-based guess when no type is given: joined_on → Date, is_active → Checkbox… */
export function inferType(name: string): string {
  if (/(^|_)email$/.test(name)) return "EMAIL";
  if (/(^|_)(phone|mobile)$/.test(name)) return "PHONE";
  if (/_(on|date)$|^date$|^dob$/.test(name)) return "DATE";
  if (/_at$/.test(name)) return "DATETIME";
  if (/^(is|has|can|allow)_/.test(name)) return "BOOLEAN";
  if (/(amount|price|salary|cost|total|balance|rate)$/.test(name)) return "DECIMAL";
  if (/(count|qty|quantity|age|year|rank|position)$/.test(name)) return "INT";
  if (/(notes|description|comment|body|address)$/.test(name)) return "TEXT";
  if (/(status|type|kind|level|stage|category)$/.test(name)) return "SELECT";
  return "STRING";
}

export interface QuickResult {
  fields: SchemaField[];
  error?: string;
}

export function parseQuickAdd(input: string, existing: SchemaField[], stems: string[]): QuickResult {
  const lines = input.split(/[\n;]+/).map((l) => l.trim()).filter(Boolean);
  const fields: SchemaField[] = [];
  const pool = [...existing];
  for (const line of lines) {
    const m = /^([A-Za-z][\w ]*?)\s*(?::\s*([a-zA-Z]+)\s*(?:\(([^)]*)\))?)?\s*(!)?\s*((?:\s*(?:required|unique|hidden|!))*)\s*$/.exec(line);
    if (!m) return { fields, error: `Can't read “${line}”. Try name:type, e.g. joined_on:date!` };
    const name = sanitizeFieldName(m[1]);
    const rawType = m[2]?.toLowerCase();
    const type = rawType ? ALIASES[rawType] : inferType(name);
    if (!type) return { fields, error: `Unknown type “${m[2]}”. Try string, int, decimal, date, select, ref…` };
    const mods = (m[5] ?? "").toLowerCase();
    const f: SchemaField = { id: nextFieldId(pool), name, type, required: !!m[4] || /required|!/.test(mods), unique: /unique/.test(mods), list: !/hidden/.test(mods) };
    const args = m[3]?.trim();
    if (usesLength(type)) f.length = type === "EMAIL" ? 254 : type === "PHONE" ? 32 : DEFAULT_LENGTH;
    if (type === "STRING" && args && /^\d+$/.test(args)) f.length = Number(args);
    if (type === "DECIMAL") {
      const [p, s] = (args ?? "12,2").split(",").map((x) => Number(x.trim()));
      f.precision = p || 12;
      f.scale = Number.isFinite(s) ? s : 2;
    }
    if (type === "SELECT") {
      f.options = args ? args.split(/[|,]/).map((x) => x.trim()).filter(Boolean) : [];
      f.length = Math.max(20, ...f.options.map((o) => o.length));
    }
    if (usesReference(type)) {
      const [tgt, tf] = (args ?? "").split(".").map((x) => x.trim());
      const hit = stems.find((s) => s.toLowerCase() === (tgt || name.replace(/_id$/, "")).toLowerCase().replace(/_/g, ""));
      f.target = hit ?? tgt ?? "";
      if (type === "REFERENCE") f.target_field = tf || undefined;
    }
    if (isNumeric(type) && args && type !== "DECIMAL") void 0;
    fields.push(f);
    pool.push(f);
  }
  return { fields };
}
