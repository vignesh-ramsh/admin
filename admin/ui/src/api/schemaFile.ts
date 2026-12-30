import type { LayoutBreak, SchemaField, SchemaFileContent } from "./types";

/* A schema file's `fields` list holds fields and layout breaks ({"break": ...}, no id) in one order.
   The Schema Builder works on fields only, each carrying the breaks just above it (`field.breaks`),
   so every place that looks a field up by id keeps working. These two turn one shape into the other;
   the endpoints apply them, so nothing else sees the file's mixed list.

   A field's `length` in the file is the longest text (20), or rules: {"gte": 3, "lte": 20}, {"eq": 10}. In the
   editor it is always two numbers, `length` (longest) and `min_length` (shortest). */

const isBreakEntry = (e: unknown): e is LayoutBreak => !!e && typeof e === "object" && "break" in e;

function readLength(f: SchemaField): SchemaField {
  const raw = f.length as unknown;
  if (!raw || typeof raw !== "object") return f;
  const { gte, lte, eq } = raw as { gte?: number; lte?: number; eq?: number };
  const { length: _l, ...field } = f;
  void _l;
  const longest = eq ?? lte;
  const shortest = eq ?? gte;
  return { ...field, ...(longest != null && { length: longest }), ...(shortest != null && { min_length: shortest }) };
}

/** A field without a minimum keeps the plain number, so files that use none stay as they are. */
function writeLength(f: SchemaField): SchemaField {
  const { min_length: min, length: max, ...field } = f;
  if (min == null) return "min_length" in f ? { ...field, ...(max != null && { length: max }) } : f;
  const rules = min === max ? { eq: min } : { gte: min, ...(max != null && { lte: max }) };
  return { ...field, length: rules as unknown as number };
}

/** File → editor. A file without breaks but with the older per-field `group` gets one section break
 *  where each group starts; `group` itself is dropped (the next save writes the breaks). */
export function fromFile(content: SchemaFileContent): SchemaFileContent {
  const raw = (content.fields ?? []) as unknown[];
  const hasBreaks = raw.some(isBreakEntry);
  const fields: SchemaField[] = [];
  let pending: LayoutBreak[] = [];
  let prevGroup: string | undefined;
  for (const e of raw) {
    if (isBreakEntry(e)) {
      pending.push({ ...e });
      continue;
    }
    const { group, ...rest } = e as SchemaField;
    const field = readLength(rest);
    if (!hasBreaks && group && group !== prevGroup) pending.push({ break: "section", label: group });
    prevGroup = group || undefined;
    fields.push(pending.length ? { ...field, breaks: pending } : field);
    pending = [];
  }
  return { ...content, fields };
}

/** Editor → file: each field's breaks are written just above it, and the editor-only keys are dropped. */
export function toFile(content: SchemaFileContent): SchemaFileContent {
  const out: unknown[] = [];
  for (const f of content.fields ?? []) {
    const { breaks, group: _g, ...field } = f;
    void _g;
    for (const b of breaks ?? []) out.push(cleanBreak(b));
    out.push(writeLength(field));
  }
  return { ...content, fields: out as SchemaField[] };
}

function cleanBreak(b: LayoutBreak): LayoutBreak {
  if (b.break === "column") return { break: "column" };
  const out: LayoutBreak = { break: b.break, label: (b.label ?? "").trim() };
  if (b.break === "section" && b.collapsed) out.collapsed = true;
  return out;
}
