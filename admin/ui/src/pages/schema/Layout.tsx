import { AlertTriangle, ArrowDown, ArrowUp, Columns2, Folder, Heading, Plus, Trash2, X } from "lucide-react";
import type { LayoutBreak } from "@/api/types";
import { cn } from "../../lib/cn";
import { computeLayout, MAX_BREAK_LABEL, MAX_COLUMN_BREAKS } from "../../lib/layout";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, Switch } from "../../ui/Inputs";
import type { Issue } from "./logic";
import { rowId, type Row } from "./rows";
import { sideWheel } from "../../lib/sideWheel";

/* Layout breaks in the Schema Builder: the bar that adds them, the inspector for one, and the Layout
   tab's outline of what Row Details will show. The rules are lib/layout's. */

const KIND: Record<LayoutBreak["break"], { label: string; hint: string; icon: typeof Folder; tone: string }> = {
  tab: { label: "Tab", hint: "Starts a new tab in Row Details", icon: Folder, tone: "text-layout-tab" },
  section: { label: "Section", hint: "Starts a new titled card", icon: Heading, tone: "text-layout-section" },
  column: { label: "Column", hint: "Next column of the card", icon: Columns2, tone: "text-layout-column" },
};

/** The bar at the foot of the Fields tab. Normally it adds: a field, or a tab, section or column break (below the
 *  selected row). While fields are ticked it turns into their bulk actions. It scrolls sideways when it does not fit. */
export function FieldDock({ onAddField, onAddBreak, bulk, card }: {
  /** At the foot of the desktop's fields card, where Review & apply is the page's one main button. */
  card?: boolean;
  onAddField: () => void;
  onAddBreak: (kind: LayoutBreak["break"]) => void;
  bulk: null | {
    count: number;
    total: number;
    allRequired: boolean;
    allUnique: boolean;
    /** Every ticked field that can be a list column is one. */
    allList: boolean;
    /** None of the ticked fields can be a list column. */
    noList: boolean;
    /** How many ticked fields can never be list columns (File, Files, Child table): left as they are. */
    listSkipped: number;
    onRequired: () => void;
    onUnique: () => void;
    onList: () => void;
    onDelete: () => void;
    onAll: () => void;
    onClear: () => void;
  };
}) {
  // `!` because the shared Button size (h-10 on a phone) is otherwise the later, stronger rule.
  const small = "max-sm:h-8! max-sm:px-2.5! max-sm:text-[12.5px]!";
  return (
    <div className="shrink-0 border-t border-border bg-surface">
      <div className={cn("flex w-full flex-col gap-2 px-3 py-2", !card && "mx-auto max-w-3xl sm:px-5")}>
        {bulk ? (
          <div ref={sideWheel} role="toolbar" aria-label="Actions for the selected fields" className="scrollbar-none flex items-center gap-1.5 overflow-x-auto sm:gap-2">
            <IconButton size="xs" label="Clear selection (Esc)" icon={<X size={15} />} onClick={bulk.onClear} className="max-sm:h-8 max-sm:w-8 sm:h-8 sm:w-8" />
            <span className="shrink-0 whitespace-nowrap text-[12.5px] font-semibold tnum sm:text-[13px]" role="status">{bulk.count} selected</span>
            {bulk.count < bulk.total && <Button variant="ghost" className={small} onClick={bulk.onAll}>All {bulk.total}</Button>}
            <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
            <Button variant="secondary" className={small} onClick={bulk.onRequired} title={bulk.allRequired ? "They are all required: make them optional" : "Mark them required. Any that already are stay required."}>{bulk.allRequired ? "Optional" : "Required"}</Button>
            <Button variant="secondary" className={small} onClick={bulk.onUnique} title={bulk.allUnique ? "They are all unique: stop requiring unique values" : "Make them unique. Any that already are stay unique."}>{bulk.allUnique ? "Not unique" : "Unique"}</Button>
            <Button variant="secondary" className={small} disabled={bulk.noList} onClick={bulk.onList} title={bulk.noList ? "A File, Files or Child table field is never a column of the list" : `${bulk.allList ? "Hide them from" : "Show them in"} the Data Browser list${bulk.listSkipped ? `. ${bulk.listSkipped} selected can never be list columns (File, Files, Child table) and are left as they are.` : "."}`}>{bulk.allList ? "Hide from list" : "List view"}{bulk.listSkipped > 0 && !bulk.noList && <span className="text-text-faint">·{bulk.listSkipped} skipped</span>}</Button>
            <Button variant="danger-ghost" className={small} icon={<Trash2 size={14} />} onClick={bulk.onDelete}>Delete</Button>
          </div>
        ) : (
          <>
            <div ref={sideWheel} role="toolbar" aria-label="Add to the table" className="scrollbar-none flex items-center gap-2 overflow-x-auto">
              <Button variant={card ? "secondary" : "primary"} icon={<Plus size={14} />} onClick={onAddField} title="Add a field below the selected one (N)">Add field</Button>
              <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
              {(["section", "column", "tab"] as const).map((k) => {
                const K = KIND[k];
                return (
                  <Button key={k} onClick={() => onAddBreak(k)} icon={<K.icon size={13} className={K.tone} />} title={`${K.hint}. Added below the selected row.`}>
                    {K.label}
                  </Button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function BreakInspector({
  brk,
  issues,
  onChange,
  onMove,
  onRemove,
  onClose,
}: {
  brk: LayoutBreak;
  issues: Issue[];
  onChange: (patch: Partial<LayoutBreak>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onClose?: () => void;
}) {
  const K = KIND[brk.break];
  const setKind = (k: LayoutBreak["break"]) => {
    if (k === brk.break) return;
    if (k === "column") onChange({ break: k, label: undefined, collapsed: undefined });
    else onChange({ break: k, label: brk.label ?? (k === "tab" ? "New tab" : "New section"), collapsed: k === "section" ? brk.collapsed : undefined });
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <span className={cn("flex h-7 w-7 items-center justify-center rounded-md bg-sunken", K.tone)} aria-hidden="true"><K.icon size={14} /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold">{K.label} break</p>
          <p className="text-[12px] text-text-faint">Layout only: no id, not a column, never migrated</p>
        </div>
        <IconButton label="Remove break (⌫)" icon={<Trash2 size={15} />} onClick={onRemove} className="hover:text-danger" />
        {onClose && <IconButton label="Close" icon={<X size={16} />} onClick={onClose} />}
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        {issues.length > 0 && (
          <ul className="flex flex-col gap-1 border-b border-border bg-danger-bg/50 px-4 py-2.5">
            {issues.map((x, i) => <li key={i} className={cn("flex items-start gap-1.5 text-[12.5px]", x.level === "error" ? "text-danger" : "text-warning")}><AlertTriangle size={13} className="mt-0.5 shrink-0" />{x.message}</li>)}
          </ul>
        )}
        <div className="flex flex-col gap-4 p-4">
          <Field label="Break type">
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Break type">
              {(["tab", "section", "column"] as const).map((k) => {
                const X = KIND[k];
                const on = brk.break === k;
                return (
                  <button key={k} type="button" role="radio" aria-checked={on} onClick={() => setKind(k)} className={cn("flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-left", on ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
                    <span className="flex items-center gap-1.5 text-[13px] font-semibold"><X.icon size={13} className={X.tone} />{X.label}</span>
                    <span className="text-[11.5px] leading-tight text-text-faint">{X.hint}</span>
                  </button>
                );
              })}
            </div>
          </Field>
          {brk.break === "column" ? (
            <p className="text-[12.5px] leading-snug text-text-muted">
              The fields after this break, up to the next section or tab break, form the next column of the card. At most {MAX_COLUMN_BREAKS} column breaks in a section, so up to {MAX_COLUMN_BREAKS + 1} columns; on a narrow screen they stack.
            </p>
          ) : (
            <Field label={brk.break === "tab" ? "Tab label" : "Section title"} htmlFor="brk-label" hint={brk.break === "tab" ? "Shown on the tab. Each tab needs its own label." : "Leave it blank for a card without a heading."}>
              <Input id="brk-label" value={brk.label ?? ""} maxLength={MAX_BREAK_LABEL} onChange={(e) => onChange({ label: e.target.value })} placeholder={brk.break === "tab" ? "e.g. Billing" : "e.g. Address"} invalid={issues.some((x) => x.level === "error" && /label/.test(x.message))} autoComplete="off" />
            </Field>
          )}
          {brk.break === "section" && (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <span>
                <span className="block text-[13px] font-medium">Start collapsed</span>
                <span className="block text-[12px] text-text-faint">The card opens folded in Row Details</span>
              </span>
              <Switch checked={!!brk.collapsed} onChange={(v) => onChange({ collapsed: v || undefined })} label="Start collapsed" />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<ArrowUp size={13} />} onClick={() => onMove(-1)}>Move up</Button>
            <Button size="sm" icon={<ArrowDown size={13} />} onClick={() => onMove(1)}>Move down</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The Layout tab: tabs → cards → columns, as Row Details will draw them, plus the layout's problems. */
export function LayoutPanel({ rows, issues, onPick }: { rows: Row[]; issues: Issue[]; onPick: (id: string) => void }) {
  const names = new Map(rows.filter((r): r is Extract<Row, { kind: "field" }> => r.kind === "field").map((r) => [r.field.name || r.field.id, r.field.id]));
  const entries = rows.map((r) => (r.kind === "break" ? r.brk : { field: r.field.name || r.field.id }));
  const { tabs } = computeLayout(entries);
  const ids = rows.map(rowId);
  const mine = issues.filter((x) => x.fieldId && ids.includes(x.fieldId) && rows.some((r) => r.kind === "break" && r.key === x.fieldId));
  const hasBreaks = rows.some((r) => r.kind === "break");
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-4 sm:p-6">
      <p className="text-[13px] text-text-muted">
        {hasBreaks ? "How Row Details lays this table out. Click a field to select it in the list." : "No breaks yet, so Row Details shows every field in one Details tab. Add tab, section or column breaks from the Fields tab."}
      </p>
      {mine.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {mine.map((x, i) => (
            <li key={i}>
              <button type="button" onClick={() => onPick(x.fieldId!)} className={cn("flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-[12.5px]", x.level === "error" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}>
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />{x.message}
              </button>
            </li>
          ))}
        </ul>
      )}
      {tabs.map((t, ti) => (
        <section key={ti} className="overflow-hidden rounded-xl border border-layout-tab/35 bg-surface">
          <button type="button" disabled={t.at < 0} onClick={() => onPick(ids[t.at])} className="flex w-full items-center gap-2 bg-layout-tab-bg px-3 py-2 text-left text-[13px] font-semibold text-layout-tab disabled:cursor-default">
            <Folder size={14} />{t.label}{t.at < 0 && <span className="font-normal text-text-faint">· fields above the first tab break</span>}
          </button>
          <div className="flex flex-col gap-2 p-2.5">
            {t.sections.map((s, si) => (
              <div key={si} className="rounded-lg border border-dashed border-layout-section/40 p-2.5">
                <p className={cn("mb-2 text-[12.5px] font-semibold", s.label ? "text-layout-section" : "text-text-faint")}>{s.label || "Untitled card"}{s.collapsed && <span className="font-normal text-text-faint"> · starts collapsed</span>}</p>
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${s.columns.length}, minmax(0, 1fr))` }}>
                  {s.columns.map((col, ci) => (
                    <div key={ci} className="flex min-w-0 flex-col gap-1">
                      {col.map((name) => (
                        <button key={name} type="button" onClick={() => names.get(name) && onPick(names.get(name)!)} className="truncate rounded-md bg-sunken px-2 py-1 text-left font-mono text-[12px] hover:bg-hover">{name}</button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
