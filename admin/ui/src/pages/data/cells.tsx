import { useEffect, useRef, useState } from "react";
import { Check, FileText, Link2, Minus, Paperclip, Rows3, Search } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatBytes, formatDate, formatDateTime, formatMoney, formatNumber, relativeTime } from "../../lib/format";
import { isNumeric, typeMeta } from "../../lib/fieldTypes";
import type { Row } from "@/api/types";
import { refLabel, tableOfStem, useRefLabelVersion } from "../../data/refs";
import { useRefOptions } from "../../data/refOptions";
import { OptionPill } from "../../ui/Badge";
import { CONTROL, Input, Select, Switch, Textarea } from "../../ui/Inputs";
import { Popover } from "../../ui/Popover";

/* ---------- validation (same rules as admin's pages/data/validate.ts) ---------- */

export function validateValue(f: SchemaField, v: unknown): string | null {
  const empty = v === null || v === undefined || v === "";
  if (empty) return f.required ? "Required" : null;
  if (f.type === "EMAIL" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v))) return "Not a valid email address";
  if ((f.type === "INT" || f.type === "BIGINT") && !/^-?\d+$/.test(String(v))) return "Whole numbers only";
  if ((f.type === "DECIMAL" || f.type === "FLOAT") && Number.isNaN(Number(v))) return "Not a number";
  if (f.type === "DECIMAL" && f.scale !== undefined) {
    const dec = String(v).split(".")[1];
    if (dec && dec.length > f.scale) return `At most ${f.scale} decimal places`;
  }
  if (f.length && typeof v === "string" && v.length > f.length) return `${v.length}/${f.length} characters — too long`;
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
  if (raw === "" || raw === undefined) return null;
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
        <span className="inline-flex items-center gap-1 text-text-muted">
          <Paperclip size={12} className="shrink-0" />
          <span className="truncate">{String(v)}</span>
        </span>
      );
    case "TABLE":
      return (
        <span className="inline-flex items-center gap-1 text-text-muted">
          <Rows3 size={12} /> {String(v)} rows
        </span>
      );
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
  const cls = cn("absolute inset-0 z-10 h-full w-full rounded-none border-0 bg-surface px-3 text-[13px] text-text shadow-[inset_0_0_0_2px_var(--accent-action)] outline-none", err && "animate-shake shadow-[inset_0_0_0_2px_var(--danger)]", isNumeric(f.type) && "text-right tnum");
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
      return (
        <div className={cn(CONTROL, "flex h-8 items-center gap-2 px-2.5 max-sm:h-10")}>
          <FileText size={14} className="shrink-0 text-text-faint" />
          <span className="min-w-0 flex-1 truncate">{s || <span className="text-text-faint">No file</span>}</span>
          <span className="shrink-0 text-[12.5px] font-medium text-accent-700 dark:text-accent-300">{s ? "Replace" : "Upload"}</span>
        </div>
      );
    default: {
      const counter = f.length && (f.type === "STRING" || f.type === "EMAIL" || f.type === "PHONE");
      return (
        <div className="relative">
          <Input
            id={id}
            value={s}
            invalid={invalid}
            type={f.type === "EMAIL" ? "email" : f.type === "PHONE" ? "tel" : "text"}
            inputMode={isNumeric(f.type) ? "decimal" : undefined}
            onChange={(e) => onChange(e.target.value)}
            className={cn(isNumeric(f.type) && "text-right tnum", counter && "pr-14")}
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

/** Search-as-you-type picker over the target table's rows. */
export function RefPicker({ field: f, value, onChange, invalid, id }: { field: SchemaField; value: string | null; onChange: (v: unknown) => void; invalid?: boolean; id: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  useRefLabelVersion();
  const { options: results, loading } = useRefOptions(f, q, open);
  const label = value ? refLabel(f, value) : null;
  return (
    <>
      <button ref={btn} id={id} type="button" onClick={() => setOpen((v) => !v)} aria-invalid={invalid} className={cn(CONTROL, "flex h-8 items-center gap-2 px-2.5 text-left max-sm:h-10", invalid && "border-danger")}>
        <Link2 size={13} className="shrink-0 text-text-faint" />
        <span className={cn("min-w-0 flex-1 truncate", !label && "text-text-faint")}>{label ?? `Choose ${f.target}…`}</span>
        <span className="shrink-0 text-[12px] text-text-faint">{f.target}</span>
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={Math.max(260, btn.current?.offsetWidth ?? 0)} title={`Choose ${f.target}`} className="p-1.5">
        <div className="relative mb-1">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${f.target}…`} className={cn(CONTROL, "h-8 pl-8 max-sm:h-10")} />
        </div>
        <div className="max-h-64 overflow-y-auto">
          {!f.required && (
            <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] text-text-faint hover:bg-hover">
              None
            </button>
          )}
          {results.map((r) => (
            <button key={r.id} type="button" onClick={() => { onChange(r.value); setOpen(false); }} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5", r.value === value && "bg-selected")}>
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="shrink-0 font-mono text-[11.5px] text-text-faint">{r.id.slice(0, 8)}</span>
              {r.value === value && <Check size={13} className="text-accent-700 dark:text-accent-300" />}
            </button>
          ))}
          {results.length === 0 && !loading && <p className="px-2 py-3 text-[13px] text-text-faint">{q ? `No ${f.target} matches “${q}”.` : `No ${f.target} rows yet.`}</p>}
          {loading && results.length === 0 && <p className="px-2 py-3 text-[13px] text-text-faint">Searching…</p>}
        </div>
      </Popover>
    </>
  );
}

export function TypeGlyph({ type, size = 13, className }: { type: string; size?: number; className?: string }) {
  const M = typeMeta(type).icon;
  return <M size={size} className={cn("shrink-0 text-text-faint", className)} aria-hidden="true" />;
}
