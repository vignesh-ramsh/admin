import type { SchemaField, SchemaImpact } from "@/api/types";
import { formatNumber, plural } from "../../lib/format";

/* What the rows already in a table say about a draft, in words (the facts come from preview_schema_impact). */

export interface ImpactLine {
  field: string;
  text: string;
  /** fails: the migration cannot succeed as drafted. loses: it succeeds and data is lost. info: worth knowing. */
  risk: "fails" | "loses" | "info";
  examples?: string[];
}

/** "1 row holds", "3 rows hold". */
const rows = (n: number, one: string, many: string) => `${plural(n, "row")} ${n === 1 ? one : many}`;

/** `saved` is the file on disk (to tell whether a REFERENCE was re-pointed); `draft` is what is being reviewed. */
export function describeImpact(impact: SchemaImpact | undefined, draft: SchemaField[], saved: SchemaField[]): ImpactLine[] {
  if (!impact || !impact.applied) return [];
  const out: ImpactLine[] = [];
  const total = impact.row_count;
  const before = new Map(saved.map((f) => [f.id, f]));
  const kept = new Map(draft.map((f) => [f.id, f]));

  for (const [id, m] of Object.entries(impact.fields)) {
    const f = m.name;
    const now = kept.get(id);
    if (m.blank) out.push({ field: f, risk: "fails", text: `${formatNumber(m.blank)} of ${formatNumber(total)} rows are empty here, so it can't be made required yet.` });
    if (m.duplicates) out.push({ field: f, risk: "fails", text: `${rows(m.duplicates, "shares", "share")} a value with another row, so a unique index can't be built.`, examples: m.examples?.duplicates });
    if (m.unconvertible) out.push({ field: f, risk: "fails", text: `${rows(m.unconvertible, "holds", "hold")} a value that won't read as the new type (an estimate: it errs toward flagging).`, examples: m.examples?.unconvertible });
    if (m.too_long) out.push({ field: f, risk: "fails", text: `${rows(m.too_long, "holds", "hold")} text longer than the new limit.`, examples: m.examples?.too_long });
    if (m.too_short) out.push({ field: f, risk: "info", text: `${rows(m.too_short, "holds", "hold")} text shorter than the minimum. What is there stays until it is edited.`, examples: m.examples?.too_short });
    if (m.overflow) out.push({ field: f, risk: "fails", text: `${rows(m.overflow, "holds", "hold")} a number too large for the new precision.` });
    if (m.rounded) out.push({ field: f, risk: "loses", text: `${plural(m.rounded, "row")} would lose decimal places.` });
    if (m.outside_options) out.push({ field: f, risk: "info", text: `${rows(m.outside_options, "holds", "hold")} a value that is no longer an option. They keep it until edited.` });
    if (m.filled) {
      if (!now) out.push({ field: f, risk: "loses", text: `${rows(m.filled, "has", "have")} a value here that will be gone.` });
      else if (now.type === "REFERENCE" && before.get(id)?.target !== now.target) out.push({ field: f, risk: "loses", text: `${rows(m.filled, "points", "point")} at the old table; those ids won't resolve in ${now.target || "the new one"}.` });
    }
  }
  for (const [key, g] of Object.entries(impact.unique_together)) {
    if (g.duplicates) out.push({ field: key, risk: "fails", text: `${rows(g.duplicates, "repeats", "repeat")} the same combination, so this unique group can't be built.`, examples: g.examples });
  }
  const order = { fails: 0, loses: 1, info: 2 } as const;
  return out.sort((a, b) => order[a.risk] - order[b.risk]);
}

/** Rows per stored value of one field, from the live table. */
export function optionUsage(impact: SchemaImpact | undefined, fieldId: string): Map<string, number> {
  return new Map(Object.entries(impact?.fields[fieldId]?.option_usage ?? {}));
}
