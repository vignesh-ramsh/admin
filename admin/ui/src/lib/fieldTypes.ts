import {
  AlignLeft, AtSign, Binary, Braces, Calendar, CalendarClock, CircleDot, Clock3, Files, Hash, KeyRound,
  Link2, Paperclip, Phone, Sigma, TableProperties, ToggleRight, Type, Variable, type LucideIcon,
} from "lucide-react";
import type { SchemaField } from "@/api/types";

/* Canonical field types — the same list as admin/ui/src/pages/data/
   fieldTypes.ts (BASE_TYPES + SYSTEM_ONLY_TYPES), now with the metadata
   a picker needs to be browsable instead of a 19-item native <select>. */

export type TypeCategory = "text" | "number" | "time" | "choice" | "relation" | "file" | "advanced";

export interface TypeMeta {
  type: string;
  label: string;
  hint: string;
  category: TypeCategory;
  icon: LucideIcon;
}

export const CATEGORY_LABEL: Record<TypeCategory, string> = {
  text: "Text",
  number: "Number",
  time: "Date & time",
  choice: "Choice",
  relation: "Relation",
  file: "File",
  advanced: "Advanced",
};

/* Category tint — semantic engine tokens only, so it re-themes with the
   preset. Used for the small type glyph beside every field name: in the Schema Builder (field list, Field
   Properties, the type drop-down) and in Row Details. */
export const CATEGORY_TONE: Record<TypeCategory, string> = {
  text: "text-info bg-info-bg",
  number: "text-success bg-success-bg",
  time: "text-warning bg-warning-bg",
  choice: "text-accent-700 bg-accent-100 dark:text-accent-300 dark:bg-accent-900",
  relation: "text-danger bg-danger-bg",
  file: "text-text-muted bg-active",
  advanced: "text-text-muted bg-active",
};

/** Types that are never a column of the Data Browser's list, so "Show in Data Browser list" does not apply to them:
 *  a File and Files field are opened from the row, and a Child table field shows its rows inside the row. */
const NOT_LISTABLE = new Set(["FILE", "MULTIFILE", "TABLE"]);
export const isListable = (type: string): boolean => !NOT_LISTABLE.has(type);
/** Whether a field is a column of the list: its type can be, and it has not been switched off. */
export const isListed = (f: { type: string; list?: boolean }): boolean => isListable(f.type) && f.list !== false;

/** The icon size for a type: the Short text "T" is a tall, heavy shape, so it is drawn a little smaller to look the
 *  same size as the others. */
export function glyphSize(type: string, size: number): number {
  return type === "STRING" ? size - 1.5 : size;
}

export const TYPES: TypeMeta[] = [
  { type: "STRING", label: "Short text", hint: "One line, with a max length", category: "text", icon: Type },
  { type: "TEXT", label: "Long text", hint: "Multi-line, no length limit", category: "text", icon: AlignLeft },
  { type: "EMAIL", label: "Email", hint: "Validated email address", category: "text", icon: AtSign },
  { type: "PHONE", label: "Phone", hint: "Phone number", category: "text", icon: Phone },
  { type: "INT", label: "Integer", hint: "Whole number, 32-bit", category: "number", icon: Hash },
  { type: "BIGINT", label: "Big integer", hint: "Whole number, 64-bit", category: "number", icon: Binary },
  { type: "FLOAT", label: "Float", hint: "Approximate decimal", category: "number", icon: Variable },
  { type: "DECIMAL", label: "Decimal", hint: "Exact precision and scale, for money", category: "number", icon: Sigma },
  { type: "DATE", label: "Date", hint: "Calendar date", category: "time", icon: Calendar },
  { type: "TIME", label: "Time", hint: "Time of day", category: "time", icon: Clock3 },
  { type: "DATETIME", label: "Date & time", hint: "Timestamp", category: "time", icon: CalendarClock },
  { type: "SELECT", label: "Select", hint: "One option from a fixed list", category: "choice", icon: CircleDot },
  { type: "BOOLEAN", label: "Checkbox", hint: "True or false", category: "choice", icon: ToggleRight },
  { type: "REFERENCE", label: "Reference", hint: "Links to a row in another table", category: "relation", icon: Link2 },
  { type: "TABLE", label: "Child table", hint: "Owns rows of a child table", category: "relation", icon: TableProperties },
  { type: "FILE", label: "File", hint: "One uploaded file", category: "file", icon: Paperclip },
  { type: "MULTIFILE", label: "Files", hint: "Several uploaded files", category: "file", icon: Files },
  { type: "JSON", label: "JSON", hint: "Structured data", category: "advanced", icon: Braces },
  { type: "UUID", label: "UUID", hint: "A unique identifier. Generated for you on new rows, or entered by hand", category: "advanced", icon: KeyRound },
];

const BY_TYPE = new Map(TYPES.map((t) => [t.type, t]));
export function typeMeta(type: string): TypeMeta {
  return BY_TYPE.get(type) ?? { type, label: type, hint: "", category: "advanced", icon: Braces };
}

export const usesLength = (t: string) => t === "STRING" || t === "EMAIL" || t === "PHONE" || t === "SELECT";
/** A Select's values are its options, so a shortest text means nothing there (pgdb refuses it). */
export const usesMinLength = (t: string) => usesLength(t) && t !== "SELECT";
export const usesOptions = (t: string) => t === "SELECT";
export const usesReference = (t: string) => t === "REFERENCE" || t === "TABLE";
export const usesDecimal = (t: string) => t === "DECIMAL";
export const isNumeric = (t: string) => t === "INT" || t === "BIGINT" || t === "FLOAT" || t === "DECIMAL";
export const isTextual = (t: string) => t === "STRING" || t === "TEXT" || t === "EMAIL" || t === "PHONE";
export const isTemporal = (t: string) => t === "DATE" || t === "DATETIME" || t === "TIME";

/** Short, human summary of a field's shape: "Decimal(12,2)", "→ Department". */
export function typeSummary(f: Pick<SchemaField, "type" | "length" | "min_length" | "precision" | "scale" | "options" | "target">): string {
  const m = typeMeta(f.type);
  if (usesDecimal(f.type)) return `${m.label}(${f.precision ?? 12},${f.scale ?? 2})`;
  if (usesReference(f.type)) return `${m.label} → ${f.target || "?"}`;
  if (usesOptions(f.type)) return `${m.label} · ${(f.options ?? []).length} options`;
  if (usesLength(f.type) && f.min_length) return `${m.label}(${lengthRange(f.min_length, f.length)})`;
  if (usesLength(f.type) && f.length) return `${m.label}(${f.length})`;
  return m.label;
}

/** "3–20", or "exactly 10". */
export const lengthRange = (min: number, max: number = UNSET_LENGTH) => (min === max ? `exactly ${min}` : `${min}–${max}`);

/** Postgres column type the field becomes — shown in the migration preview. */
export function sqlType(f: SchemaField): string {
  switch (f.type) {
    case "STRING": case "EMAIL": case "PHONE": case "SELECT": return `varchar(${f.length ?? UNSET_LENGTH})`;
    case "TEXT": return "text";
    case "INT": return "integer";
    case "BIGINT": return "bigint";
    case "FLOAT": return "double precision";
    case "DECIMAL": return `numeric(${f.precision ?? 12},${f.scale ?? 2})`;
    case "BOOLEAN": return "boolean";
    case "DATE": return "date";
    case "TIME": return "time";
    case "DATETIME": return "timestamptz";
    case "JSON": case "MULTIFILE": return "jsonb";
    case "REFERENCE": case "UUID": case "FILE": return "uuid";
    default: return "—";
  }
}

/** Matches admin's own rule (and pgdb.fields.parse_field's): ^[a-z][a-z0-9_]*$. */
export function sanitizeFieldName(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
}

export function nextFieldId(fields: SchemaField[]): string {
  let max = 0;
  for (const f of fields) {
    const m = /(\d+)\s*$/.exec(f.id || "");
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return "AA" + String(max + 1).padStart(2, "0");
}

export const SYSTEM_FIELD_NAMES = ["id", "created_at", "updated_at", "created_by", "updated_by"];

/** "LeavePolicy" → "leavepolicy" — the stem→physical-table rule, the same one the server applies
 *  (pgdb.model.slugify_table_name): lowercase, every run of anything but a-z, 0-9 or "_" becomes "_", and
 *  the ends are trimmed of "_". It does NOT split at capitals: "FilerFile" is the table `filerfile`. */
export function physicalName(stem: string): string {
  return stem
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The longest text when a field sets none (pgdb.fields.DEFAULT_STRING_LENGTH). */
export const UNSET_LENGTH = 255;
/** Max length a new text or select field starts with. */
export const DEFAULT_LENGTH = 20;
