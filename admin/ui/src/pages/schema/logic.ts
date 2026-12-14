import type { LayoutEntry, SchemaField, SchemaFileContent } from "@/api/types";
import { toFile } from "@/api/schemaFile";
import { computeLayout, isBreak } from "../../lib/layout";
import { tableName, type SchemaFile } from "../../data/schemaFiles";
import { DEFAULT_LENGTH, isNumeric, nextFieldId, sanitizeFieldName, sqlType, SYSTEM_FIELD_NAMES, usesDecimal, usesLength, usesOptions, usesReference } from "../../lib/fieldTypes";

/* ================= validation ================= */

export interface Issue {
  level: "error" | "warning";
  message: string;
  fieldId?: string;
  area?: "fields" | "indexes";
}

/** A normal table has no identifier of its own yet: no field that is both Required and Unique, and no Unique together
 *  group. Not an error (every row has its generated id); the builder shows advice until one is declared. */
export function needsIdentifier(file: SchemaFile): boolean {
  const c = file.content;
  if (file.kind === "patches" || c.system || c.child || !c.fields.length) return false;
  return !c.fields.some((f) => f.unique && f.required) && !(c.unique_together ?? []).length;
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

  // A table can own a child table only once (the server refuses it too); another table may point at the same child.
  const childLinks = new Map<string, string>();
  for (const f of base) if (f.type === "TABLE" && f.target) childLinks.set(f.target, f.name);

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
        const first = childLinks.get(f.target);
        if (first !== undefined) out.push({ level: "error", message: `${label}: this table already has a Child table field (${first}) for ${f.target}. A table can own a child table only once.`, fieldId: f.id });
        else childLinks.set(f.target, f.name);
      }
      if (f.type === "REFERENCE" && f.target && f.target_field) {
        const t = all.find((x) => x.kind === "schemas" && x.name === f.target);
        if (t && !t.content.fields.some((x) => x.name === f.target_field)) out.push({ level: "error", message: `${label}: ${f.target} has no field “${f.target_field}”.`, fieldId: f.id });
        else if (t && f.target_field !== "id" && !t.content.fields.some((x) => x.name === f.target_field && x.unique)) out.push({ level: "error", message: `${label}: “${f.target_field}” isn't unique on ${f.target}, so it can't be pointed at.`, fieldId: f.id });
      }
    }
    if (usesDecimal(f.type)) {
      const p = f.precision ?? 12;
      const s = f.scale ?? 2;
      if (p < 1 || p > 38) out.push({ level: "error", message: `${label}: precision must be 1–38.`, fieldId: f.id });
      if (s < 0 || s > p) out.push({ level: "error", message: `${label}: scale can't exceed precision.`, fieldId: f.id });
    }
    if (f.auto_generate && f.type !== "UUID") out.push({ level: "error", message: `${label}: only a UUID field can generate its value.`, fieldId: f.id });
    if (f.auto_generate && f.default != null && f.default !== "") out.push({ level: "error", message: `${label}: a field has either a default or Auto Generate, not both.`, fieldId: f.id });
    if (f.type === "TABLE" && (f.audit_ignore || f.audit_hide)) out.push({ level: "error", message: `${label}: a child table can't be ignored or hidden in the audit trail — set that on the child table's fields.`, fieldId: f.id });
    if (usesLength(f.type) && f.length !== undefined && (f.length < 1 || f.length > 10485760)) out.push({ level: "error", message: `${label}: length must be at least 1.`, fieldId: f.id });
  }
  const keys = c.fields.filter((f) => f.primary_key).length;
  if (system && keys !== 1) out.push({ level: "error", message: keys ? "A system table has exactly one primary key." : "A system table declares its own primary key: add a UUID field and switch on Primary key.", area: "fields" });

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

/** How the plan words a table's audit options: its fields marked audit_ignore / audit_hide. */
const auditText = (fields: SchemaField[]) => {
  const ignored = fields.filter((f) => f.audit_ignore).map((f) => f.name);
  const hidden = fields.filter((f) => f.audit_hide).map((f) => f.name);
  return [ignored.length && `${ignored.join(", ")} never recorded`, hidden.length && `${hidden.join(", ")} shown as ****`].filter(Boolean).join("; ");
};

/** The audit ops for one field whose audit flags `before` → `f` changed (before undefined: a new field). */
function auditFieldOps(before: SchemaField | undefined, f: SchemaField): PlanOp[] {
  const ops: PlanOp[] = [];
  if (!!before?.audit_ignore !== !!f.audit_ignore)
    ops.push({ kind: "audit", description: f.audit_ignore ? `Audit trail: ${f.name} is never recorded` : `Audit trail: record changes to ${f.name} again`, destructive: false });
  if (!!before?.audit_hide !== !!f.audit_hide)
    ops.push({ kind: "audit", description: f.audit_hide ? `Audit trail: show ${f.name}'s value as ****` : `Audit trail: show ${f.name}'s value again`, destructive: false });
  return ops;
}

/* ================= change list ================= */

/** What the draft changes compared with the file on disk, in the builder's own words. It is the quick count in
    the changes bar and the "edited" marks on fields. The migration that would really run, and what it does to
    the rows already in the table, come from the server when the review opens (preview_schema_plan and
    preview_schema_impact). */
export interface PlanOp {
  kind: "create_table" | "add_column" | "drop_column" | "rename_column" | "alter_type" | "set_not_null" | "drop_not_null" | "add_unique" | "drop_unique" | "options" | "foreign_key" | "create_index" | "drop_index" | "audit" | "metadata" | "set_default" | "drop_default";
  description: string;
  destructive: boolean;
}

const WIDENING: Record<string, string[]> = { INT: ["BIGINT", "FLOAT", "DECIMAL"], BIGINT: ["DECIMAL"], STRING: ["TEXT"], EMAIL: ["STRING", "TEXT"], PHONE: ["STRING", "TEXT"], SELECT: ["STRING", "TEXT"], DATE: ["DATETIME"] };

export function plan(saved: SchemaFile | null, draft: SchemaFile, all: SchemaFile[]): PlanOp[] {
  const ops: PlanOp[] = [];
  const isPatch = draft.kind === "patches";
  const table = tableName(draft);
  const c = draft.content;

  if (!saved || !saved.applied) {
    if (isPatch) {
      for (const f of c.fields) if (f.type !== "TABLE") ops.push({ kind: "add_column", description: `Add ${table}.${f.name} ${sqlType(f)}${f.required ? " NOT NULL" : ""}`, destructive: false });
    } else {
      const cols = c.fields.filter((f) => f.type !== "TABLE").length;
      ops.push({ kind: "create_table", description: `Create table ${table} — ${cols} column${cols === 1 ? "" : "s"}${c.system ? "" : " + id, created/updated stamps"}`, destructive: false });
      if (c.audit) ops.push({ kind: "audit", description: `Create audit table _audit_${table}${auditText(c.fields) ? ` — ${auditText(c.fields)}` : ""}`, destructive: false });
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
      ops.push({ kind: "add_column", description: `Add column ${col(f)} ${sqlType(f)}${f.required ? " NOT NULL" : ""}${f.auto_generate ? " DEFAULT generated UUID" : f.default != null ? ` DEFAULT ${JSON.stringify(f.default)}` : ""}`, destructive: false });
      if (f.unique) ops.push({ kind: "add_unique", description: `Add unique index on ${col(f)}`, destructive: false });
      continue;
    }
    if (o.name !== f.name) ops.push({ kind: "rename_column", description: `Rename column ${table}.${o.name} → ${f.name}`, destructive: false });
    if (o.type !== f.type) {
      ops.push({ kind: "alter_type", description: `Change ${col(f)} from ${sqlType(o)} to ${sqlType(f)}`, destructive: !WIDENING[o.type]?.includes(f.type) });
    } else {
      if (usesLength(f.type) && (f.length ?? 140) !== (o.length ?? 140)) ops.push({ kind: "alter_type", description: `Change ${col(f)} to ${sqlType(f)}`, destructive: (f.length ?? 140) < (o.length ?? 140) });
      if (usesDecimal(f.type) && (f.precision !== o.precision || f.scale !== o.scale)) ops.push({ kind: "alter_type", description: `Change ${col(f)} to ${sqlType(f)}`, destructive: (f.scale ?? 2) < (o.scale ?? 2) || (f.precision ?? 12) < (o.precision ?? 12) });
      if (usesOptions(f.type) && JSON.stringify(f.options) !== JSON.stringify(o.options)) {
        const removed = (o.options ?? []).filter((x) => !(f.options ?? []).includes(x));
        ops.push({ kind: "options", description: `Update ${f.name} options${removed.length ? ` — removes ${removed.map((x) => `“${x}”`).join(", ")}` : ""}`, destructive: false });
      }
      if (usesReference(f.type) && f.target !== o.target) ops.push({ kind: "foreign_key", description: `Point ${col(f)} at ${f.target} instead of ${o.target}`, destructive: true });
    }
    if (!o.auto_generate && f.auto_generate) ops.push({ kind: "set_default", description: `Generate a UUID for ${col(f)} when a new row leaves it empty (new rows only; existing rows keep their values)`, destructive: false });
    if (o.auto_generate && !f.auto_generate) ops.push({ kind: "drop_default", description: `Stop generating ${col(f)} for new rows (existing rows keep their values)`, destructive: false });
    if (!o.required && f.required) ops.push({ kind: "set_not_null", description: `Make ${col(f)} required (NOT NULL)`, destructive: false });
    if (o.required && !f.required) ops.push({ kind: "drop_not_null", description: `Make ${col(f)} optional`, destructive: false });
    if (!o.unique && f.unique) ops.push({ kind: "add_unique", description: `Add unique index on ${col(f)}`, destructive: false });
    if (o.unique && !f.unique) ops.push({ kind: "drop_unique", description: `Drop unique index on ${col(f)}`, destructive: false });
  }
  for (const o of s.fields) {
    if (after.has(o.id)) continue;
    ops.push({ kind: "drop_column", description: o.type === "TABLE" ? `Unlink child table ${o.target}` : `Drop column ${table}.${o.name}`, destructive: true });
  }

  if (!s.audit && c.audit) ops.push({ kind: "audit", description: `Create audit table _audit_${table}; start recording changes${auditText(c.fields) ? ` — ${auditText(c.fields)}` : ""}`, destructive: false });
  if (s.audit && !c.audit) ops.push({ kind: "audit", description: `Stop auditing ${table}`, destructive: false });
  // a field's audit flags, on a table that stays audited (a patch: its table's)
  const audited = isPatch ? !!all.find((x) => x.kind === "schemas" && x.name === draft.name)?.content.audit : !!s.audit && !!c.audit;
  if (audited) for (const f of c.fields) if (f.type !== "TABLE") ops.push(...auditFieldOps(before.get(f.id), f));

  const diffGroups = (a: { key: string; fields: string[] }[] = [], b: { key: string; fields: string[] }[] = [], add: PlanOp["kind"], drop: PlanOp["kind"], what: string) => {
    const A = new Map(a.map((x) => [x.key, x.fields.join(",")]));
    const B = new Map(b.map((x) => [x.key, x.fields.join(",")]));
    for (const [k, v] of B) if (A.get(k) !== v) ops.push({ kind: add, description: `${A.has(k) ? "Rebuild" : "Create"} ${what} ${k} on (${v.replace(/,/g, ", ")})`, destructive: false });
    for (const [k] of A) if (!B.has(k)) ops.push({ kind: drop, description: `Drop ${what} ${k}`, destructive: false });
  };
  diffGroups(s.index, c.index, "create_index", "drop_index", "index");
  diffGroups(s.unique_together, c.unique_together, "add_unique", "drop_unique", "unique constraint");

  const uiOnly =
    JSON.stringify(s.fields.map((f) => [f.id, f.breaks ?? null, f.list ?? true])) !== JSON.stringify(c.fields.filter((f) => before.has(f.id)).map((f) => [f.id, f.breaks ?? null, f.list ?? true])) ||
    s.fields.filter((f) => after.has(f.id)).map((f) => f.id).join() !== c.fields.filter((f) => before.has(f.id)).map((f) => f.id).join() ||
    !!s.child !== !!c.child;
  if (uiOnly) ops.push({ kind: "metadata", description: "Field order, layout breaks or list visibility", destructive: false });
  void all;
  return ops;
}

/** The layout rules (lib/layout) as builder issues. `items` is the editor's list in order: a break or a
 *  field, with the id the list selects it by (a field's id, a break's key). */
export function layoutIssues(items: { entry: LayoutEntry; id: string }[], isPatch: boolean): Issue[] {
  if (!items.some((x) => isBreak(x.entry))) return [];
  if (isPatch) return [{ level: "error", message: "A patch can't hold layout breaks: the table's own schema lays it out.", area: "fields" }];
  return computeLayout(items.map((x) => x.entry)).problems.map((p) => ({ level: p.level, message: p.message, fieldId: p.at >= 0 ? items[p.at].id : undefined, area: "fields" as const }));
}

/* ================= serialisation & diff ================= */

/** The file exactly as save_schema_file writes it: layout breaks back in `fields` (api/schemaFile). */
export function toDisk(file: SchemaFile): SchemaFileContent {
  const c = { ...file.content, fields: toFile(file.content).fields };
  if (file.kind === "patches") return { fields: c.fields, ...(c.index?.length ? { index: c.index } : {}) };
  return {
    system: !!c.system,
    audit: !!c.audit,
    child: !!c.child,
    // a field's audit flags mean nothing without the audit trail (pgdb refuses them): kept in the draft, not written
    fields: c.audit ? c.fields : c.fields.map(({ audit_ignore: _i, audit_hide: _h, ...f }) => f),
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
    if (type === "UUID") f.auto_generate = true;
    if (isNumeric(type) && args && type !== "DECIMAL") void 0;
    fields.push(f);
    pool.push(f);
  }
  return { fields };
}
