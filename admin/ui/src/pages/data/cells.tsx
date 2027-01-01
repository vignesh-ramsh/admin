import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Link2, Minus, Paperclip, Rows3 } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatBytes, formatDate, formatDateTime, formatMoney, formatNumber, relativeTime } from "../../lib/format";
import { CATEGORY_TONE, glyphSize, isNumeric, typeMeta } from "../../lib/fieldTypes";
import type { Row } from "@/api/types";
import { refLabel, shortId, tableOfStem, useRefLabelVersion } from "../../data/refs";
import { fileName } from "../../data/fileNames";
import { parentRef } from "../../data/parents";
import { OptionPill } from "../../ui/Badge";
import { Input, Select, Switch, Textarea } from "../../ui/Inputs";
import { cleanEntries, MultiFileEditor } from "./MultiFile";
import { FilePicker, RefPicker } from "./pickers";

/* ---------- validation (same rules as admin's pages/data/validate.ts) ---------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `creating`: a new row. A required UUID that generates its own value may be left empty then: it is made on save. */
export function validateValue(f: SchemaField, v: unknown, creating = false): string | null {
  const empty = v === null || v === undefined || v === "" || (f.type === "MULTIFILE" && cleanEntries(v) === null);
  if (empty) return f.required && !(creating && f.auto_generate) ? "Required" : null;
  if (f.type === "MULTIFILE" && Array.isArray(v)) {
    // a row with a label but no file is the mistake; a completely blank row is just dropped on save
    const missing = v.findIndex((e: { label?: unknown; fileid?: unknown } | null) => !e?.fileid && String(e?.label ?? "").trim() !== "");
    return missing >= 0 ? `Row ${missing + 1}: choose a file` : null;
  }
  if (f.type === "EMAIL" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))) return "Not a valid email address";
  if (f.type === "UUID" && !UUID_RE.test(String(v).trim())) return "Not a valid UUID (8-4-4-4-12 hex digits)";
  if ((f.type === "INT" || f.type === "BIGINT") && !/^-?\d+$/.test(String(v))) return "Whole numbers only";
  if ((f.type === "DECIMAL" || f.type === "FLOAT") && Number.isNaN(Number(v))) return "Not a number";
  if (f.type === "DECIMAL" && f.scale !== undefined) {
    const dec = String(v).split(".")[1];
    if (dec && dec.length > f.scale) return `At most ${f.scale} decimal places`;
  }
  if (f.length && typeof v === "string" && v.length > f.length) return `${v.length}/${f.length} characters — too long`;
  if (f.min_length && typeof v === "string" && [...v].length < f.min_length) return f.min_length === f.length ? `Must be exactly ${f.length} characters` : `At least ${f.min_length} character${f.min_length === 1 ? "" : "s"}`;
  if (f.type === "JSON" && typeof v === "string") {
    try {
      JSON.parse(v);
    } catch {
      return "Invalid JSON";
    }
  }
  return null;
}

/** Turn an input's raw string back into the column's value. */
export function coerce(f: SchemaField, raw: unknown): unknown {
  if (f.type === "MULTIFILE") return cleanEntries(raw);
  if (raw === "" || raw === undefined) return null;
  if (f.type === "UUID" && typeof raw === "string") return raw.trim().toLowerCase() || null;
  if (isNumeric(f.type) && typeof raw === "string") return Number.isNaN(Number(raw)) ? raw : Number(raw);
  if (f.type === "JSON" && typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

export const INLINE_EDITABLE = new Set(["STRING", "TEXT", "EMAIL", "PHONE", "INT", "BIGINT", "FLOAT", "DECIMAL", "DATE", "SELECT", "BOOLEAN"]);

export function defaultWidth(f: SchemaField): number {
  switch (f.type) {
    case "BOOLEAN": return 104;
    case "INT": case "BIGINT": return 116;
    case "DATE": return 132;
    case "DATETIME": return 156;
    case "DECIMAL": case "FLOAT": return 150;
    case "SELECT": return 150;
    case "EMAIL": return 240;
    case "TEXT": return 280;
    case "PHONE": return 160;
    case "REFERENCE": return 190;
    case "UUID": return 300;
    default: return Math.min(260, Math.max(150, (f.length ?? 140) * 6));
  }
}

export const alignRight = (f: SchemaField) => isNumeric(f.type);

/* ---------- read-only cell ---------- */

export function CellView({ field: f, row, onOpenRef }: { field: SchemaField; row: Row; onOpenRef?: (table: string, value: string, field?: string) => void }) {
  useRefLabelVersion();
  const v = row[f.name];
  if (v === null || v === undefined || v === "") return <span className="text-text-faint/70" aria-label="empty">—</span>;
  switch (f.type) {
    case "BOOLEAN":
      return v ? <Check size={15} className="text-success" aria-label="Yes" /> : <Minus size={15} className="text-text-faint" aria-label="No" />;
    case "SELECT":
      return <OptionPill value={String(v)} />;
    case "DATE":
      return <span className="tnum">{formatDate(String(v))}</span>;
    case "DATETIME":
      return <span title={formatDateTime(String(v))}>{relativeTime(String(v))}</span>;
    case "DECIMAL":
      return <span className="tnum">{row.currency && /salary|amount|budget|price|revenue/.test(f.name) ? formatMoney(Number(v), String(row.currency)) : formatNumber(Number(v), f.scale ?? 2)}</span>;
    case "INT": case "BIGINT": case "FLOAT":
      return <span className="tnum">{f.name === "size" ? formatBytes(Number(v)) : formatNumber(Number(v))}</span>;
    case "REFERENCE": {
      const label = refLabel(f, v);
      const target = tableOfStem(f.target);
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (target) onOpenRef?.(target, String(v), f.target_field);
          }}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-sunken px-1.5 py-px text-[12.5px] text-text hover:border-accent-400 hover:text-accent-700 dark:hover:text-accent-300"
          title={`Open ${label} in ${f.target}`}
        >
          <Link2 size={11} className="shrink-0 text-text-faint" />
          <span className="truncate">{label}</span>
        </button>
      );
    }
    case "JSON":
      return <span className="font-mono text-[12px] text-text-muted">{Array.isArray(v) ? `[ ${v.join(", ")} ]` : `{ ${Object.keys(v as object).length} keys }`}</span>;
    case "FILE":
      return (
        <span className="inline-flex items-center gap-1 text-text-muted" title={String(v)}>
          <Paperclip size={12} className="shrink-0" />
          <span className="truncate">{fileName(v) ?? shortId(v)}</span>
        </span>
      );
    case "MULTIFILE":
      return (
        <span className="inline-flex items-center gap-1 text-text-muted">
          <Paperclip size={12} className="shrink-0" />
          {Array.isArray(v) ? `${v.length} file${v.length === 1 ? "" : "s"}` : "files"}
        </span>
      );
    case "REFERENCE_UUID": {
      // A child table's parent: its name, and the table it is in (a child table can have several).
      const p = parentRef(v);
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (p) onOpenRef?.(p.table, String(v));
          }}
          disabled={!p}
          className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-sunken px-1.5 py-px text-[12.5px] text-text enabled:hover:border-accent-400 enabled:hover:text-accent-700 dark:enabled:hover:text-accent-300"
          title={p ? `Open ${p.label} in ${p.table}` : String(v)}
        >
          <Link2 size={11} className="shrink-0 text-text-faint" />
          {p && <span className="shrink-0 text-text-faint">{p.table}</span>}
          <span className="truncate">{p ? p.label : shortId(v)}</span>
        </button>
      );
    }
    case "TABLE":
      return (
        <span className="inline-flex items-center gap-1 text-text-muted">
          <Rows3 size={12} /> {String(v)} rows
        </span>
      );
    case "UUID":
      return <span className="font-mono text-[12px] text-text-muted">{String(v)}</span>;
    case "EMAIL":
      return <span className="text-text-muted">{String(v)}</span>;
    case "PHONE":
      return <span className="tnum text-text-muted">{String(v)}</span>;
    case "TEXT":
      return <span className="text-text-muted">{String(v)}</span>;
    default:
      return <>{String(v)}</>;
  }
}

/* ---------- in-cell editor ---------- */

export function CellEditor({ field: f, initial, onCommit, onCancel }: { field: SchemaField; initial: unknown; onCommit: (v: unknown, move?: "down" | "right" | "left") => void; onCancel: () => void }) {
  const [v, setV] = useState<string>(initial === null || initial === undefined ? "" : String(initial));
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (ref.current && "select" in ref.current && f.type !== "SELECT" && f.type !== "DATE") ref.current.select();
  }, [f.type]);
  const commit = (move?: "down" | "right" | "left") => {
    const value = coerce(f, v);
    const e = validateValue(f, value);
    if (e) {
      setErr(e);
      return;
    }
    onCommit(value, move);
  };
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Enter") { e.preventDefault(); commit("down"); }
    else if (e.key === "Tab") { e.preventDefault(); commit(e.shiftKey ? "left" : "right"); }
    else if (e.key === "Escape") { e.preventDefault(); onCancel(); }
  };
  const cls = cn("absolute inset-0 z-10 h-full w-full rounded-none border-0 bg-surface px-3 text-[13px] text-text shadow-[inset_0_0_0_2px_var(--accent-action)] outline-none", err && "animate-shake shadow-[inset_0_0_0_2px_var(--danger)]", isNumeric(f.type) && "tnum");
  return (
    <>
      {f.type === "SELECT" ? (
        <select ref={ref} value={v} onChange={(e) => { setV(e.target.value); onCommit(e.target.value || null); }} onKeyDown={onKey} onBlur={() => onCancel()} className={cls}>
          <option value="">—</option>
          {(f.options ?? []).map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <input
          ref={ref}
          type={f.type === "DATE" ? "date" : isNumeric(f.type) ? "text" : "text"}
          inputMode={isNumeric(f.type) ? "decimal" : undefined}
          value={v}
          onChange={(e) => { setV(e.target.value); setErr(null); }}
          onKeyDown={onKey}
          onBlur={() => commit()}
          className={cls}
          aria-label={`Edit ${f.name}`}
          aria-invalid={!!err}
        />
      )}
      {err && <span role="alert" className="absolute left-0 top-full z-20 mt-1 whitespace-nowrap rounded-md bg-danger px-2 py-1 text-[12px] font-medium text-white shadow-pop">{err}</span>}
    </>
  );
}

/* ---------- a labelled form field (row panel, child-row dialog) ---------- */

/** In a form, beside the name of a field that points at a row: open that row. */
export function OpenLink({ table, onOpen }: { table: string; onOpen: () => void }) {
  return (
    <button type="button" onClick={(e) => { e.preventDefault(); onOpen(); }} title={`Open this ${table} row`} className="ml-auto inline-flex min-w-0 items-center gap-0.5 text-[12px] font-normal text-accent-700 hover:underline dark:text-accent-300">
      <span className="truncate">{table}</span>
      <ArrowUpRight size={12} className="shrink-0" />
    </button>
  );
}

export function FormField({ field: f, value, onChange, error, changed, id, className, onOpenRef }: { field: SchemaField; value: unknown; onChange: (v: unknown) => void; error?: string | null; changed?: boolean; id: string; className?: string; onOpenRef?: (table: string, value: string, field?: string) => void }) {
  const target = f.type === "REFERENCE" && value ? tableOfStem(f.target) : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="flex items-center gap-1.5 text-[12.5px] font-medium text-text-muted">
        <TypeBadge type={f.type} />
        <span className="font-mono text-text">{f.name}</span>
        {f.required && <span className="text-danger" aria-label="required">*</span>}
        {changed && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
        {target && onOpenRef ? (
          <OpenLink table={f.target!} onOpen={() => onOpenRef(target, String(value), f.target_field)} />
        ) : (
          <span className="ml-auto truncate text-[12px] font-normal text-text-faint">{f.type === "REFERENCE" ? `→ ${f.target}` : f.auto_generate ? `${typeMeta(f.type).label} · auto` : typeMeta(f.type).label}</span>
        )}
      </label>
      <FieldControl id={id} field={f} value={value} invalid={!!error} onChange={onChange} />
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}

/* ---------- full form control (row panel) ---------- */

export function FieldControl({ field: f, value, onChange, invalid, id }: { field: SchemaField; value: unknown; onChange: (v: unknown) => void; invalid?: boolean; id: string }) {
  const s = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  switch (f.type) {
    case "BOOLEAN":
      return (
        <div className="flex h-8 items-center gap-2">
          <Switch checked={!!value} onChange={onChange} label={f.name} />
          <span className="text-[13px] text-text-muted">{value ? "Yes" : "No"}</span>
        </div>
      );
    case "SELECT":
      return (
        <Select id={id} value={s} onChange={(e) => onChange(e.target.value || null)} aria-invalid={invalid}>
          <option value="">—</option>
          {(f.options ?? []).map((o) => <option key={o}>{o}</option>)}
        </Select>
      );
    case "TEXT":
      return <Textarea id={id} value={s} invalid={invalid} onChange={(e) => onChange(e.target.value)} rows={3} />;
    case "JSON":
      return <Textarea id={id} value={typeof value === "string" ? value : s} invalid={invalid} mono onChange={(e) => onChange(e.target.value)} rows={4} spellCheck={false} />;
    case "DATE":
      return <Input id={id} type="date" value={s} invalid={invalid} onChange={(e) => onChange(e.target.value)} className="tnum" />;
    case "DATETIME":
      return <Input id={id} type="datetime-local" value={s.slice(0, 16)} invalid={invalid} onChange={(e) => onChange(e.target.value)} />;
    case "TIME":
      return <Input id={id} type="time" value={s} invalid={invalid} onChange={(e) => onChange(e.target.value)} />;
    case "REFERENCE":
      return <RefPicker id={id} field={f} value={value as string | null} onChange={onChange} invalid={invalid} />;
    case "FILE":
      return <FilePicker id={id} value={(value as string | null) || null} onChange={onChange} invalid={invalid} required={f.required} />;
    case "MULTIFILE":
      return <MultiFileEditor id={id} value={value} onChange={onChange} invalid={invalid} />;
    default: {
      const counter = f.length && (f.type === "STRING" || f.type === "EMAIL" || f.type === "PHONE");
      return (
        <div className="relative">
          <Input
            id={id}
            value={s}
            invalid={invalid}
            mono={f.type === "UUID"}
            placeholder={f.type === "UUID" ? (f.auto_generate ? "Generated when saved" : "00000000-0000-0000-0000-000000000000") : undefined}
            spellCheck={f.type === "UUID" ? false : undefined}
            type={f.type === "EMAIL" ? "email" : f.type === "PHONE" ? "tel" : "text"}
            inputMode={isNumeric(f.type) ? "decimal" : undefined}
            onChange={(e) => onChange(e.target.value)}
            className={cn(isNumeric(f.type) && "tnum", counter && "pr-14")}
          />
          {counter && s.length > (f.length ?? 0) * 0.6 && (
            <span className={cn("pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] tnum", s.length > (f.length ?? 0) ? "text-danger" : "text-text-faint")}>
              {s.length}/{f.length}
            </span>
          )}
        </div>
      );
    }
  }
}

/** The type icon as the Schema Builder draws it: a small tile in the type's category colour. Used inside Row Details. */
export function TypeBadge({ type, size = 11 }: { type: string; size?: number }) {
  const m = typeMeta(type);
  return (
    <span className={cn("flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded", CATEGORY_TONE[m.category])} aria-hidden="true">
      <m.icon size={glyphSize(type, size)} />
    </span>
  );
}

export function TypeGlyph({ type, size = 13, className }: { type: string; size?: number; className?: string }) {
  const M = typeMeta(type).icon;
  return <M size={glyphSize(type, size)} className={cn("shrink-0 text-text-faint", className)} aria-hidden="true" />;
}
