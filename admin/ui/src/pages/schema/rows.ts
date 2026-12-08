import type { LayoutBreak, SchemaField } from "@/api/types";

/* The editor's display order: fields and layout breaks (tab / section / column) in one list. A break
   has no field id; in the file it sits in `fields` just above the field it precedes, and in the
   editor's SchemaField it rides on that field as `breaks` (api/schemaFile). Reordering never touches
   a field's id. */
export type Row = { kind: "field"; field: SchemaField } | { kind: "break"; key: string; brk: LayoutBreak };

let n = 0;
export const breakKey = () => `brk-${++n}`;
/** What the list and the builder select a row by: a field's id, or a break's key. */
export const rowId = (r: Row) => (r.kind === "field" ? r.field.id : r.key);
export const isBreakId = (id: string | null | undefined) => !!id && id.startsWith("brk-");

export function deriveRows(fields: SchemaField[]): Row[] {
  const rows: Row[] = [];
  for (const f of fields) {
    for (const b of f.breaks ?? []) rows.push({ kind: "break", key: breakKey(), brk: b });
    const { breaks: _b, ...field } = f;
    void _b;
    rows.push({ kind: "field", field });
  }
  return rows;
}

/** Fields with their breaks attached. Breaks after the last field have nothing to sit above, so they
 *  stay in the editor's rows but are not in the file until a field follows them. */
export function extractFields(rows: Row[]): SchemaField[] {
  const out: SchemaField[] = [];
  let pending: LayoutBreak[] = [];
  for (const r of rows) {
    if (r.kind === "break") {
      pending.push(r.brk);
      continue;
    }
    const { breaks: _b, group: _g, ...field } = r.field;
    void _b;
    void _g;
    out.push(pending.length ? { ...field, breaks: pending } : field);
    pending = [];
  }
  return out;
}
