import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ListFilter, Plus, Search, Trash2, X } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { isNumeric, typeMeta } from "../../lib/fieldTypes";
import { loadRefLabels, refLabel, useRefLabelVersion } from "../../data/refs";
import { useRefOptions } from "../../data/refOptions";
import { Button, Kbd } from "../../ui/Button";
import { Checkbox, CONTROL, Input } from "../../ui/Inputs";
import { Popover } from "../../ui/Popover";
import { Segmented } from "../../ui/Tabs";
import { isComplete, opsFor, type Condition } from "./model";
import { TypeGlyph } from "./cells";

let seq = 1000;

export function summarize(f: SchemaField | undefined, c: Condition): string {
  const op = f ? opsFor(f).find((o) => o.op === c.op) : undefined;
  if (!f || !op) return c.field;
  if (c.op === "is_null") return "is empty";
  if (!isComplete(c)) return `${op.label} …`;
  const fmt = (v: unknown) => (f.type === "REFERENCE" ? refLabel(f, v) ?? "?" : f.type === "DATE" ? formatDate(String(v)) : f.type === "BOOLEAN" ? (v ? "yes" : "no") : String(v));
  if (c.op === "range") {
    const [a, b] = c.value as unknown[];
    return `${op.label} ${fmt(a)} and ${fmt(b)}`;
  }
  if (Array.isArray(c.value)) {
    const vs = c.value.map(fmt);
    return `${op.label} ${vs.length > 2 ? `${vs.slice(0, 2).join(", ")} +${vs.length - 2}` : vs.join(", ")}`;
  }
  return `${op.label} ${fmt(c.value)}`;
}

function blankValue(input: string): unknown {
  if (input === "options" || input === "refs") return [];
  if (input === "range") return ["", ""];
  if (input === "bool") return true;
  return "";
}

export function newCondition(f: SchemaField): Condition {
  const op = opsFor(f)[0];
  return { id: ++seq, field: f.name, op: op.op, value: blankValue(op.input) };
}

function ConditionEditor({ field: f, cond, onChange, onRemove, onDone }: { field: SchemaField; cond: Condition; onChange: (c: Condition) => void; onRemove: () => void; onDone: () => void }) {
  const ops = opsFor(f);
  const op = ops.find((o) => o.op === cond.op) ?? ops[0];
  const [q, setQ] = useState("");
  const { options: refRows } = useRefOptions(f, q, f.type === "REFERENCE");
  const toggle = (v: unknown) => {
    const arr = Array.isArray(cond.value) ? (cond.value as unknown[]) : [];
    onChange({ ...cond, value: arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v] });
  };
  const inputType = op.input === "date" || (op.input === "range" && (f.type === "DATE" || f.type === "DATETIME")) ? "date" : "text";

  return (
    <div className="flex flex-col gap-3 p-3" onKeyDown={(e) => e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && onDone()}>
      <div className="flex items-center gap-2 text-[13px]">
        <TypeGlyph type={f.type} />
        <span className="font-mono font-medium">{f.name}</span>
        <span className="text-text-faint">{typeMeta(f.type).label}</span>
      </div>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Operator">
        {ops.map((o) => (
          <button
            key={o.op}
            type="button"
            role="radio"
            aria-checked={o.op === op.op}
            title={`list_rows operator: ${o.op}`}
            onClick={() => onChange({ ...cond, op: o.op, value: o.input === op.input ? cond.value : blankValue(o.input) })}
            className={cn("h-7 rounded-md border px-2 text-[12.5px] font-medium max-sm:h-9", o.op === op.op ? "border-accent-500 bg-selected text-text" : "border-border text-text-muted hover:bg-hover")}
          >
            {o.label}
          </button>
        ))}
      </div>

      {(op.input === "text" || op.input === "number" || op.input === "date" || op.input === "datetime") && (
        <Input autoFocus type={op.input === "text" || op.input === "number" ? "text" : "date"} inputMode={op.input === "number" ? "decimal" : undefined} value={String(cond.value ?? "")} onChange={(e) => onChange({ ...cond, value: isNumeric(f.type) && e.target.value !== "" ? e.target.value : e.target.value })} placeholder="Value" aria-label="Value" />
      )}
      {op.input === "range" && (
        <div className="flex items-center gap-2">
          <Input autoFocus type={inputType} aria-label="From" value={String((cond.value as unknown[])[0] ?? "")} onChange={(e) => onChange({ ...cond, value: [e.target.value, (cond.value as unknown[])[1]] })} placeholder="From" />
          <span className="text-text-faint">and</span>
          <Input type={inputType} aria-label="To" value={String((cond.value as unknown[])[1] ?? "")} onChange={(e) => onChange({ ...cond, value: [(cond.value as unknown[])[0], e.target.value] })} placeholder="To" />
        </div>
      )}
      {op.input === "bool" && <Segmented label="Value" value={cond.value ? "yes" : "no"} onChange={(v) => onChange({ ...cond, value: v === "yes" })} items={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />}
      {op.input === "options" && (
        <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
          {(f.options ?? []).map((o) => {
            const on = (cond.value as unknown[]).includes(o);
            return (
              <button key={o} type="button" onClick={() => toggle(o)} className="flex items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5">
                <Checkbox checked={on} onChange={() => toggle(o)} label={o} />
                {o}
              </button>
            );
          })}
        </div>
      )}
      {(op.input === "ref" || op.input === "refs") && (
        <div className="flex flex-col gap-1">
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${f.target}…`} className={cn(CONTROL, "h-8 pl-8 max-sm:h-10")} />
          </div>
          <div className="max-h-52 overflow-y-auto">
            {refRows.map((r) => {
              const on = op.input === "ref" ? cond.value === r.value : (cond.value as unknown[]).includes(r.value);
              return (
                <button key={r.id} type="button" onClick={() => (op.input === "ref" ? onChange({ ...cond, value: r.value }) : toggle(r.value))} className={cn("flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-[13px] hover:bg-hover", on && "bg-selected")}>
                  {op.input === "refs" ? <Checkbox checked={on} onChange={() => toggle(r.value)} label={r.label} /> : <span className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-accent-action" : "bg-transparent")} />}
                  <span className="truncate">{r.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border pt-3">
        <Button variant="danger-ghost" size="xs" icon={<Trash2 size={13} />} onClick={onRemove}>Remove</Button>
        <span className="flex-1" />
        <span className="flex items-center gap-1 text-[12px] text-text-faint max-sm:hidden"><Kbd>↵</Kbd> done</span>
        <Button variant="primary" size="xs" icon={<Check size={13} />} onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

export function FilterChip({ field, cond, onChange, onRemove, autoOpen }: { field: SchemaField | undefined; cond: Condition; onChange: (c: Condition) => void; onRemove: () => void; autoOpen?: boolean }) {
  const [open, setOpen] = useState(!!autoOpen);
  const ref = useRef<HTMLDivElement>(null);
  const complete = isComplete(cond);
  useRefLabelVersion();
  // A reference chosen earlier (a saved view, a link) shows its name, not its id.
  const refIds = field?.type === "REFERENCE" ? (Array.isArray(cond.value) ? cond.value : [cond.value]).filter((v): v is string => typeof v === "string" && !!v) : [];
  const refKey = refIds.join(",");
  useEffect(() => {
    if (field && refIds.length) void loadRefLabels([field], refIds.map((v) => ({ id: v, [field.name]: v })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field?.name, refKey]);
  return (
    <>
      <div ref={ref} className={cn("flex h-8 shrink-0 items-center overflow-hidden rounded-md border text-[13px] max-sm:h-10", complete ? "border-accent-500/50 bg-selected" : "border-dashed border-border-strong bg-surface")}>
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex h-full items-center gap-1.5 pl-2 pr-1.5 hover:bg-hover">
          {field && <TypeGlyph type={field.type} size={12} />}
          <span className="font-mono text-[12.5px] font-medium text-text">{cond.field}</span>
          <span className="max-w-[220px] truncate text-text-muted">{summarize(field, cond)}</span>
        </button>
        <button type="button" aria-label={`Remove filter on ${cond.field}`} onClick={onRemove} className="flex h-full w-7 items-center justify-center border-l border-border/60 text-text-faint hover:bg-hover hover:text-text">
          <X size={13} />
        </button>
      </div>
      {field && (
        <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} width={340} title={`Filter ${cond.field}`}>
          <ConditionEditor field={field} cond={cond} onChange={onChange} onRemove={() => { setOpen(false); onRemove(); }} onDone={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

/** "+ Filter": pick a column (searchable, with types), then edit its condition. */
export function AddFilter({ fields, onAdd, btnRef, open, setOpen, compact, label }: { fields: SchemaField[]; onAdd: (c: Condition) => void; btnRef: React.RefObject<HTMLButtonElement | null>; open: boolean; setOpen: (v: boolean) => void; compact?: boolean; /** The button's text where the F key does not open it (a dialog). */ label?: string }) {
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Condition | null>(null);
  const [idx, setIdx] = useState(0);
  const list = fields.filter((f) => f.type !== "TABLE" && f.type !== "JSON" && f.type !== "FILE" && f.type !== "MULTIFILE" && (!q || f.name.includes(q.toLowerCase())));
  const close = () => {
    setOpen(false);
    setDraft(null);
    setQ("");
  };
  const pick = (f: SchemaField) => setDraft(newCondition(f));
  const df = draft ? fields.find((f) => f.name === draft.field) : undefined;
  return (
    <>
      <Button ref={btnRef} size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setOpen(!open)} className="border border-dashed border-border-strong" kbd={compact || label ? undefined : "F"}>
        {compact ? <ListFilter size={14} /> : label ?? "Filter"}
      </Button>
      <Popover anchor={btnRef.current} open={open} onClose={close} width={draft ? 340 : 280} title={draft ? `Filter ${draft.field}` : "Filter by"}>
        {draft && df ? (
          <div>
            <button type="button" onClick={() => setDraft(null)} className="flex items-center gap-1 px-3 pt-2 text-[12.5px] text-text-faint hover:text-text">
              <ArrowLeft size={12} /> All columns
            </button>
            <ConditionEditor
              field={df}
              cond={draft}
              onChange={setDraft}
              onRemove={() => setDraft(null)}
              onDone={() => {
                if (isComplete(draft)) onAdd(draft);
                close();
              }}
            />
          </div>
        ) : (
          <div className="p-1.5">
            <div className="relative mb-1">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
              <input
                autoFocus
                value={q}
                onChange={(e) => { setQ(e.target.value); setIdx(0); }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(list.length - 1, i + 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
                  if (e.key === "Enter" && list[idx]) { e.preventDefault(); pick(list[idx]); }
                }}
                placeholder="Filter by column…"
                aria-label="Find a column"
                className={cn(CONTROL, "h-8 pl-8 max-sm:h-10")}
              />
            </div>
            <div className="max-h-72 overflow-y-auto">
              {list.map((f, i) => (
                <button key={f.name} type="button" onMouseMove={() => setIdx(i)} onClick={() => pick(f)} className={cn("flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] max-sm:py-2.5", i === idx && "bg-hover")}>
                  <TypeGlyph type={f.type} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{f.name}</span>
                  <span className="text-[12px] text-text-faint">{typeMeta(f.type).label}</span>
                </button>
              ))}
              {list.length === 0 && <p className="px-2 py-3 text-[13px] text-text-faint">No column called “{q}”.</p>}
            </div>
          </div>
        )}
      </Popover>
    </>
  );
}
