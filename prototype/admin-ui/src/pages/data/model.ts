import { useMemo, useSyncExternalStore } from "react";
import type { SchemaField } from "@engine/api/types";
import { fieldsFor, refLabel, rowCount, rowsOf, schemaByStem, tableOf, type Row } from "../../data/db";
import type { SchemaFile } from "../../data/schemas";
import { useWorkspace } from "../../data/workspace";
import { isNumeric, isTemporal, isTextual } from "../../lib/fieldTypes";

/* ---------- tables ---------- */

export interface TableInfo {
  table: string;
  stem: string;
  plugin: string;
  system: boolean;
  child: boolean;
  audit: boolean;
  readOnly: boolean;
  applied: boolean;
  fields: SchemaField[];
  count: number;
  file: SchemaFile;
}

export const SYSTEM_COLUMNS: SchemaField[] = [
  { id: "sys:created_at", name: "created_at", type: "DATETIME", list: false },
  { id: "sys:updated_at", name: "updated_at", type: "DATETIME", list: false },
  { id: "sys:created_by", name: "created_by", type: "STRING", list: false },
  { id: "sys:updated_by", name: "updated_by", type: "STRING", list: false },
];

export function useTables(): TableInfo[] {
  const { files } = useWorkspace();
  return useMemo(
    () =>
      files
        .filter((f) => f.kind === "schemas")
        .map((f) => ({
          table: tableOf(f),
          stem: f.name,
          plugin: f.plugin,
          system: !!f.content.system,
          child: !!f.content.child,
          audit: !!f.content.audit,
          readOnly: !!f.readOnly,
          applied: f.applied,
          fields: fieldsFor(f, files),
          count: f.applied ? rowCount(tableOf(f)) : 0,
          file: f,
        })),
    [files],
  );
}

/** The column a row is known by — its name/title, not its UUID. */
export function titleField(t: TableInfo): SchemaField | undefined {
  const pref = ["full_name", "name", "company", "title", "contact_name", "filename", "email"];
  for (const p of pref) {
    const f = t.fields.find((x) => x.name === p);
    if (f) return f;
  }
  return t.fields.find((f) => f.unique && f.type !== "UUID") ?? t.fields.find((f) => isTextual(f.type));
}
export function subtitleField(t: TableInfo): SchemaField | undefined {
  const title = titleField(t);
  return t.fields.find((f) => f.unique && f !== title && f.type !== "UUID") ?? t.fields.find((f) => f.type === "EMAIL" && f !== title);
}

/* ---------- rows store (edits live across page switches) ---------- */

const overrides = new Map<string, Row[]>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

export function getRows(table: string): Row[] {
  return overrides.get(table) ?? rowsOf(table);
}
export function setRows(table: string, rows: Row[]) {
  overrides.set(table, rows);
  emit();
}
export function useRows(table: string | null): Row[] {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (table ? getRows(table) : []), [table, v]);
}

export function newRowId(): string {
  const h = () => Math.floor(Math.random() * 16).toString(16);
  const s = (n: number) => Array.from({ length: n }, h).join("");
  return `${s(8)}-${s(4)}-4${s(3)}-a${s(3)}-${s(12)}`;
}

/* ---------- query ---------- */

export interface Condition {
  id: number;
  field: string;
  op: string;
  value: unknown;
}
export interface Query {
  search: string;
  conditions: Condition[];
  sort: { field: string; desc: boolean } | null;
}
export const EMPTY_QUERY: Query = { search: "", conditions: [], sort: null };

export interface OpDef {
  op: string;
  label: string;
  input: "text" | "number" | "date" | "datetime" | "none" | "options" | "bool" | "range" | "ref" | "refs";
}

export function opsFor(f: SchemaField): OpDef[] {
  const empty: OpDef = { op: "is_null", label: "is empty", input: "none" };
  if (f.type === "BOOLEAN") return [{ op: "eq", label: "is", input: "bool" }];
  if (f.type === "SELECT") return [{ op: "in", label: "is any of", input: "options" }, { op: "not_in", label: "is none of", input: "options" }, empty];
  if (f.type === "REFERENCE") return [{ op: "eq", label: "is", input: "ref" }, { op: "in", label: "is any of", input: "refs" }, empty];
  if (isNumeric(f.type))
    return [
      { op: "eq", label: "=", input: "number" }, { op: "ne", label: "≠", input: "number" },
      { op: "gt", label: ">", input: "number" }, { op: "gte", label: "≥", input: "number" },
      { op: "lt", label: "<", input: "number" }, { op: "lte", label: "≤", input: "number" },
      { op: "range", label: "between", input: "range" }, empty,
    ];
  if (isTemporal(f.type)) {
    const kind = f.type === "DATE" ? "date" : "datetime";
    return [
      { op: "eq", label: "is", input: kind }, { op: "lt", label: "is before", input: kind }, { op: "gt", label: "is after", input: kind },
      { op: "lte", label: "on or before", input: kind }, { op: "gte", label: "on or after", input: kind },
      { op: "range", label: "between", input: "range" }, empty,
    ];
  }
  return [
    { op: "contains", label: "contains", input: "text" }, { op: "eq", label: "is", input: "text" }, { op: "ne", label: "is not", input: "text" },
    { op: "startswith", label: "starts with", input: "text" }, { op: "endswith", label: "ends with", input: "text" }, empty,
  ];
}

export function isComplete(c: Condition): boolean {
  if (c.op === "is_null") return true;
  if (Array.isArray(c.value)) return c.op === "range" ? c.value.length === 2 && c.value.every((v) => v !== "" && v != null) : c.value.length > 0;
  return c.value !== "" && c.value !== null && c.value !== undefined;
}

/** Exactly the `filters` dict admin.list_rows takes (one {op: operand} per column). */
export function toApiFilters(conds: Condition[]): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const c of conds) {
    if (!isComplete(c)) continue;
    out[c.field] = c.op === "is_null" ? { is_null: true } : { [c.op]: c.value };
  }
  return Object.keys(out).length ? out : null;
}

function cellText(f: SchemaField | undefined, v: unknown): string {
  if (v === null || v === undefined) return "";
  if (f?.type === "REFERENCE") return refLabel(f, v) ?? "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

function test(f: SchemaField | undefined, c: Condition, v: unknown): boolean {
  const empty = v === null || v === undefined || v === "";
  if (c.op === "is_null") return empty;
  if (empty) return c.op === "ne" || c.op === "not_in";
  const num = f && isNumeric(f.type);
  const cmp = (a: unknown, b: unknown) => (num ? Number(a) - Number(b) : String(a).localeCompare(String(b)));
  const s = String(v).toLowerCase();
  const q = String(c.value ?? "").toLowerCase();
  switch (c.op) {
    case "eq": return f?.type === "BOOLEAN" ? v === c.value : f?.type === "DATETIME" ? String(v).slice(0, 10) === c.value : num ? Number(v) === Number(c.value) : s === q;
    case "ne": return num ? Number(v) !== Number(c.value) : s !== q;
    case "contains": return s.includes(q);
    case "startswith": return s.startsWith(q);
    case "endswith": return s.endsWith(q);
    case "gt": return cmp(v, c.value) > 0;
    case "gte": return cmp(v, c.value) >= 0;
    case "lt": return cmp(v, c.value) < 0;
    case "lte": return cmp(v, c.value) <= 0;
    case "range": { const [a, b] = c.value as unknown[]; return cmp(v, a) >= 0 && cmp(v, b) <= 0; }
    case "in": return (c.value as unknown[]).includes(v);
    case "not_in": return !(c.value as unknown[]).includes(v);
    default: return true;
  }
}

export function runQuery(rows: Row[], fields: SchemaField[], q: Query): Row[] {
  const byName = new Map([...fields, ...SYSTEM_COLUMNS].map((f) => [f.name, f]));
  const conds = q.conditions.filter(isComplete);
  const terms = q.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searchable = fields.filter((f) => isTextual(f.type) || f.type === "SELECT" || f.type === "REFERENCE");
  let out = rows.filter((r) => {
    for (const c of conds) if (!test(byName.get(c.field), c, r[c.field])) return false;
    for (const t of terms) if (!searchable.some((f) => cellText(f, r[f.name]).toLowerCase().includes(t))) return false;
    return true;
  });
  if (q.sort) {
    const f = byName.get(q.sort.field);
    const dir = q.sort.desc ? -1 : 1;
    const num = f && isNumeric(f.type);
    out = out.slice().sort((a, b) => {
      const av = f?.type === "REFERENCE" ? cellText(f, a[q.sort!.field]) : a[q.sort!.field];
      const bv = f?.type === "REFERENCE" ? cellText(f, b[q.sort!.field]) : b[q.sort!.field];
      const ae = av === null || av === undefined || av === "";
      const be = bv === null || bv === undefined || bv === "";
      if (ae || be) return ae && be ? 0 : ae ? 1 : -1; // empties last, either direction
      if (num) return (Number(av) - Number(bv)) * dir;
      if (typeof av === "boolean") return ((av ? 1 : 0) - (bv ? 1 : 0)) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }
  return out;
}

/** Rows elsewhere that point at this row through a REFERENCE field. */
export function inboundRefs(stem: string, tables: TableInfo[]) {
  const out: { table: TableInfo; field: SchemaField }[] = [];
  for (const t of tables) for (const f of t.fields) if (f.type === "REFERENCE" && f.target === stem) out.push({ table: t, field: f });
  return out;
}

export { schemaByStem };
