import type { LayoutBreak, SchemaField, SchemaFileContent } from "./types";

/* A schema file's `fields` list holds fields and layout breaks ({"break": ...}, no id) in one order.
   The Schema Builder works on fields only, each carrying the breaks just above it (`field.breaks`),
   so every place that looks a field up by id keeps working. These two turn one shape into the other;
   the endpoints apply them, so nothing else sees the file's mixed list. */

const isBreakEntry = (e: unknown): e is LayoutBreak => !!e && typeof e === "object" && "break" in e;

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
    const { group, ...field } = e as SchemaField;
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
    out.push(field);
  }
  return { ...content, fields: out as SchemaField[] };
}

function cleanBreak(b: LayoutBreak): LayoutBreak {
  if (b.break === "column") return { break: "column" };
  const out: LayoutBreak = { break: b.break, label: (b.label ?? "").trim() };
  if (b.break === "section" && b.collapsed) out.collapsed = true;
  return out;
}
