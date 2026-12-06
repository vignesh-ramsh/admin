import type { SchemaField } from "@engine/api/types";

/* The editor's display order: fields plus group headers. A header is
   UI-only; each field's `.group` is recomputed from the header above it
   — the same model as admin's FieldEditor (deriveRows/extractFields), so
   field ids are never touched by reordering. */
export type Row = { kind: "field"; field: SchemaField } | { kind: "group"; key: string; name: string };

let n = 0;
export const groupKey = () => `g${++n}`;

export function deriveRows(fields: SchemaField[]): Row[] {
  const rows: Row[] = [];
  let prev: string | undefined;
  for (const f of fields) {
    const g = f.group || undefined;
    if (g !== undefined && g !== prev) rows.push({ kind: "group", key: groupKey(), name: g });
    rows.push({ kind: "field", field: f });
    prev = g;
  }
  return rows;
}

export function extractFields(rows: Row[]): SchemaField[] {
  const out: SchemaField[] = [];
  let cur: string | undefined;
  for (const r of rows) {
    if (r.kind === "group") {
      cur = r.name;
      continue;
    }
    const { group: _g, ...rest } = r.field;
    void _g;
    out.push(cur ? { ...rest, group: cur } : rest);
  }
  return out;
}
