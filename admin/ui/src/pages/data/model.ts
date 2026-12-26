import type { SchemaField, TableMeta, ViewQuery } from "@/api/types";
import { isNumeric, isTemporal, isTextual } from "../../lib/fieldTypes";

/* The Data Browser's idea of a table and of a query. The rows themselves, and
   the filtering and sorting of them, are the server's: a Query below is turned
   into a list_rows request (see requestOf) and never run in the browser. */

/** A system table's primary key is the row's own id, which every row already shows and links by; any other
 *  UUID column is data like the rest. */
export const isKeyColumn = (f: SchemaField): boolean => f.type === "UUID" && !!f.primary_key;

/** The column a row is known by (its name or title, not its UUID). */
export function titleField(t: { fields: SchemaField[] }): SchemaField | undefined {
  const pref = ["full_name", "name", "company", "title", "contact_name", "filename", "email"];
  for (const p of pref) {
    const f = t.fields.find((x) => x.name === p);
    if (f) return f;
  }
  return t.fields.find((f) => f.unique && f.type !== "UUID") ?? t.fields.find((f) => isTextual(f.type));
}
export function subtitleField(t: { fields: SchemaField[] }): SchemaField | undefined {
  const title = titleField(t);
  return t.fields.find((f) => f.unique && f !== title && f.type !== "UUID") ?? t.fields.find((f) => f.type === "EMAIL" && f !== title);
}

/** Tables whose rows point at `stem` through a REFERENCE field (from the table list: no schemas are fetched). */
export function inboundRefs(stem: string, tables: TableMeta[]): { table: TableMeta; field: string }[] {
  const out: { table: TableMeta; field: string }[] = [];
  for (const t of tables) for (const r of t.references) if (r.target === stem) out.push({ table: t, field: r.field });
  return out;
}

/* ---------- query ---------- */

export interface Condition {
  id: number;
  field: string;
  op: string;
  value: unknown;
}
/** One sort column. A query holds them in order of importance: rows that tie on the first are sorted by the second. */
export interface Sort {
  field: string;
  desc: boolean;
}
/** The most list_rows takes (admin/_pagination.py). */
export const MAX_SORTS = 5;
export interface Query {
  search: string;
  conditions: Condition[];
  sort: Sort[];
}
export const EMPTY_QUERY: Query = { search: "", conditions: [], sort: [] };

/** The sort after a column header or its menu is used: a column already in the sort changes direction, or leaves it
 *  (`desc` null), in place; any other column replaces the whole sort. */
export function sortBy(sort: Sort[], field: string, desc: boolean | null): Sort[] {
  if (desc === null) return sort.filter((s) => s.field !== field);
  return sort.some((s) => s.field === field) ? sort.map((s) => (s.field === field ? { field, desc } : s)) : [{ field, desc }];
}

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
  // A UUID (and a child table's parent) is matched whole: "contains" and "starts with" would need the column as text.
  if (f.type === "UUID" || f.type === "REFERENCE_UUID") return [{ op: "eq", label: "is", input: "text" }, { op: "ne", label: "is not", input: "text" }, empty];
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


/* ---------- query <-> list_rows ---------- */

/** The part of a list_rows call a Query stands for. Search is one term, so "pune eng" looks for that text, not for two words. */
export function requestOf(q: Query): { filters: Record<string, unknown> | null; search: string[]; order_by: string[] } {
  const search = q.search.trim();
  return {
    filters: toApiFilters(q.conditions),
    search: search ? [search] : [],
    order_by: q.sort.map((s) => `${s.desc ? "-" : ""}${s.field}`),
  };
}

/** A saved view's query as the Query the toolbar edits. Operators are read back from the stored {op: operand} pairs. */
export function queryOfView(v: ViewQuery): Query {
  const conditions: Condition[] = [];
  let id = 1;
  for (const [field, spec] of Object.entries(v.filters ?? {})) {
    if (spec && typeof spec === "object" && !Array.isArray(spec)) {
      for (const [op, value] of Object.entries(spec as Record<string, unknown>)) conditions.push({ id: id++, field, op, value: op === "is_null" ? true : value });
    } else conditions.push({ id: id++, field, op: "eq", value: spec });
  }
  return {
    search: v.search.join(" "),
    conditions,
    sort: v.order_by.map((c) => ({ field: c.replace(/^-/, ""), desc: c.startsWith("-") })),
  };
}

/** What `viewDirty` compares: the meaningful parts of a Query, in a stable form. */
export function queryKey(q: Query): string {
  return JSON.stringify(requestOf(q));
}
