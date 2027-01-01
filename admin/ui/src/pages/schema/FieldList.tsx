import { useRef, useState, type DragEvent } from "react";
import { AlertCircle, Columns2, EyeOff, Folder, GripVertical, Heading, RotateCcw, Trash2 } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { stepOf } from "../../lib/neighbour";
import { cn } from "../../lib/cn";
import { CATEGORY_TONE, glyphSize, isListable, typeMeta, typeSummary } from "../../lib/fieldTypes";
import { Badge } from "../../ui/Badge";
import { IconButton } from "../../ui/Button";
import { Checkbox } from "../../ui/Inputs";
import { useLongPress, usePhone } from "../../lib/hooks";
import type { Issue } from "./logic";
import { rowId, type Row } from "./rows";

export function TypeTile({ type, size = "md" }: { type: string; size?: "sm" | "md" }) {
  const m = typeMeta(type);
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-md", CATEGORY_TONE[m.category], size === "md" ? "h-7 w-7" : "h-6 w-6")} aria-hidden="true">
      <m.icon size={glyphSize(type, size === "md" ? 14 : 12)} />
    </span>
  );
}

type Status = "new" | "edited" | null;

export function FieldList({
  rows,
  onRows,
  selectedId,
  onSelect,
  statusOf,
  issues,
  removed,
  onRestore,
  onRemove,
  onDuplicate,
  onEnter,
  readOnly,
  audited,
  multi,
}: {
  rows: Row[];
  onRows: (rows: Row[]) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  statusOf: (f: SchemaField) => Status;
  issues: Issue[];
  removed: SchemaField[];
  onRestore: (f: SchemaField) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onEnter: () => void;
  readOnly?: boolean;
  /** The table keeps an audit trail: a field's audit flags show as badges. */
  audited?: boolean;
  /** Ticking several fields at once. On a phone a long press starts it; on a wide screen a checkbox shows on hover. */
  multi?: { picked: Set<string>; on: boolean; toggle: (id: string) => void; begin: (id: string) => void; clear: () => void };
}) {
  const phone = usePhone();
  const multiOn = !!multi?.on;
  // Stays attached while ticking: the click that follows the finger lifting off must still be swallowed, or it would
  // untick the row the long press just ticked. A long press while ticking ticks or unticks that row.
  const hold = useLongPress((id) => (multiOn ? multi!.toggle(id) : multi?.begin(id)), phone && !readOnly && !!multi);
  // A touch drag starts from the grip alone: a long press anywhere else on the row is "select".
  const [gripDown, setGripDown] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const rowIdx = (id: string) => rows.findIndex((r) => rowId(r) === id);
  const issueFor = (id: string) => issues.find((x) => x.fieldId === id && x.level === "error");

  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = rows.slice();
    const [m] = next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, m);
    onRows(next);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && multiOn) { e.preventDefault(); multi!.clear(); return; }
    if (readOnly || !selectedId || stepOf(e)) return; // Shift with an arrow goes to another file
    const i = rowIdx(selectedId);
    const isField = rows[i]?.kind === "field";
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const j = e.key === "ArrowUp" ? i - 1 : i + 2;
      if (i >= 0 && j >= 0 && j <= rows.length) move(i, j);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const nx = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (nx) onSelect(rowId(nx));
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      if (isField) onDuplicate(selectedId);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      onRemove(selectedId);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onEnter();
    }
  };

  const dnd = (i: number) =>
    readOnly || multiOn
      ? {}
      : {
          draggable: !phone || gripDown === i,
          onDragStart: (e: DragEvent) => {
            setDrag(i);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(i));
          },
          onDragOver: (e: DragEvent) => {
            e.preventDefault();
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            const after = e.clientY > rect.top + rect.height / 2;
            if (over?.i !== i || over.after !== after) setOver({ i, after });
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            if (drag !== null && over) move(drag, over.i + (over.after ? 1 : 0));
            setDrag(null);
            setOver(null);
          },
          onDragEnd: () => {
            setDrag(null);
            setOver(null);
          },
        };

  // Fields sit indented under the tab and section breaks above them, as Row Details will group them.
  const depths: number[] = [];
  rows.reduce((d, r) => {
    const next = r.kind === "break" ? (r.brk.break === "tab" ? 1 : r.brk.break === "section" ? Math.min(d, 1) + 1 : d) : d;
    depths.push(next);
    return next;
  }, 0);

  return (
    <ul ref={listRef} role="listbox" aria-label="Fields" tabIndex={-1} onKeyDown={onKey} className="flex flex-col outline-none">
      {rows.map((r, i) => {
        const indicator = over && over.i === i && drag !== null && drag !== i ? (over.after ? "after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded after:bg-accent-action" : "before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded before:bg-accent-action") : "";
        if (r.kind === "break") {
          const b = r.brk;
          const sel = r.key === selectedId;
          const issue = issueFor(r.key);
          const depth = depths[i];
          const common = {
            role: "option" as const,
            "aria-selected": sel,
            tabIndex: sel ? 0 : -1,
            "data-field": r.key,
            ...dnd(i),
            onClick: () => !multiOn && onSelect(r.key),
            onFocus: () => !sel && !multiOn && onSelect(r.key),
          };
          const grip = !readOnly && <GripVertical size={13} className="shrink-0 cursor-grab opacity-40 group-hover:opacity-100" aria-hidden="true" />;
          const rm = !readOnly && <IconButton size="xs" label="Remove break" icon={<Trash2 size={12} />} onClick={(e) => { e.stopPropagation(); onRemove(r.key); }} className="opacity-0 group-hover:opacity-100 max-md:opacity-100" />;
          const flag = issue && <span title={issue.message}><AlertCircle size={14} className="text-danger" /></span>;
          if (b.break === "column")
            return (
              <li key={r.key} {...common} style={{ marginLeft: depth * 14 + 24 }} className={cn("group relative flex h-8 cursor-pointer items-center gap-2 rounded-lg border px-2 text-layout-column outline-none", sel ? "border-layout-column bg-layout-column-bg" : "border-transparent hover:bg-hover", drag === i && "opacity-40", indicator)}>
                {grip}
                <span className="h-px flex-1 border-t border-dashed border-layout-column/60" />
                <span className="flex items-center gap-1 rounded-full border border-dashed border-layout-column/60 bg-surface px-2 text-[12px] font-semibold leading-5"><Columns2 size={12} /> Column break</span>
                <span className="h-px flex-1 border-t border-dashed border-layout-column/60" />
                {flag}
                {rm}
              </li>
            );
          const isTab = b.break === "tab";
          return (
            <li
              key={r.key}
              {...common}
              style={isTab ? undefined : { marginLeft: (depth - 1) * 14 }}
              className={cn(
                "group relative flex cursor-pointer items-center gap-2 rounded-lg border px-2 outline-none",
                isTab ? "mt-3 h-10 border-layout-tab/25 bg-layout-tab-bg text-layout-tab first:mt-0" : "mt-2 h-9 text-layout-section",
                sel ? (isTab ? "border-layout-tab shadow-[0_0_0_1px_var(--color-layout-tab)]" : "border-layout-section bg-layout-section-bg") : !isTab && "border-transparent border-b-layout-section/30 hover:bg-hover",
                drag === i && "opacity-40",
                indicator,
              )}
            >
              {grip}
              {isTab ? <Folder size={14} /> : <Heading size={14} />}
              <span className="text-[12.5px] font-semibold">{isTab ? "Tab" : "Section"}</span>
              <span className={cn("min-w-0 truncate text-[13.5px] font-semibold", b.label ? "text-text" : "font-normal italic text-text-faint")}>{b.label || (isTab ? "no label" : "untitled")}</span>
              {b.collapsed && <Badge tone="neutral">starts collapsed</Badge>}
              <span className="flex-1" />
              {flag}
              {rm}
            </li>
          );
        }
        const f = r.field;
        const ticked = !!multi?.picked.has(f.id);
        const sel = f.id === selectedId && !multiOn;
        const st = statusOf(f);
        const issue = issueFor(f.id);
        return (
          <li
            key={f.id}
            role="option"
            aria-selected={sel}
            tabIndex={sel ? 0 : -1}
            data-field={f.id}
            {...dnd(i)}
            {...hold(f.id)}
            onClick={() => (multiOn ? multi!.toggle(f.id) : onSelect(f.id))}
            onFocus={() => !sel && !multiOn && onSelect(f.id)}
            style={depths[i] ? { marginLeft: depths[i] * 14 } : undefined}
            className={cn(
              "group relative flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-lg border px-2 py-1.5 outline-none transition-colors max-sm:min-h-[56px]",
              sel ? "border-accent-500 bg-selected shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent-action)_14%,transparent)]" : ticked ? "border-accent-500 bg-selected" : "border-transparent hover:bg-hover",
              drag === i && "opacity-40",
              indicator,
            )}
          >
            {!readOnly && multi && (
              <span className={cn("shrink-0 items-center", multiOn ? "flex" : "hidden sm:flex sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100 sm:focus-within:opacity-100")}>
                <Checkbox checked={ticked} onChange={() => multi.toggle(f.id)} label={`Select ${f.name || "field"}`} />
              </span>
            )}
            {!readOnly && !multiOn && <GripVertical size={14} onPointerDown={() => setGripDown(i)} onPointerUp={() => setGripDown(null)} onPointerCancel={() => setGripDown(null)} className="shrink-0 cursor-grab touch-none text-text-faint opacity-40 group-hover:opacity-100" aria-hidden="true" />}
            <TypeTile type={f.type} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5">
                <span className={cn("truncate font-mono text-[13.5px] font-medium", f.name ? "text-text" : "italic text-text-faint")}>{f.name || "unnamed"}</span>
                {f.required && <span className="text-danger" title="Required" aria-label="required">*</span>}
              </p>
              <p className="truncate text-[12.5px] text-text-faint">{typeSummary(f)}{f.default != null && f.default !== "" && <> · default <span className="font-mono">{String(f.default)}</span></>}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1 max-sm:hidden">
              {f.primary_key && <Badge tone="accent" title="The table's primary key">primary key</Badge>}
              {f.unique && <Badge tone="accent">unique</Badge>}
              {f.auto_generate && <Badge title="Left empty on a new row, a unique id is generated">auto generate</Badge>}
              {f.list === false && isListable(f.type) && <span title="Hidden from Data Browser's list" className="text-text-faint"><EyeOff size={13} /></span>}
              {audited && f.audit_ignore && <Badge title="Ignored in the audit trail: this field is never recorded in the history">audit ignored</Badge>}
              {audited && f.audit_hide && <Badge title="Hidden in the audit trail: a change is recorded, its value is shown as ****">audit hidden</Badge>}
            </div>
            <span className="flex w-14 shrink-0 justify-end">
              {issue ? <span title={issue.message}><AlertCircle size={15} className="text-danger" /></span> : st === "new" ? <Badge tone="success">new</Badge> : st === "edited" ? <Badge tone="warning">edited</Badge> : <span className="font-mono text-[11.5px] text-text-faint">{f.id}</span>}
            </span>
          </li>
        );
      })}
      {removed.map((f) => (
        <li key={`rm-${f.id}`} className="flex min-h-[44px] items-center gap-2.5 rounded-lg border border-dashed border-danger/40 bg-danger-bg/40 px-2 py-1.5 opacity-90">
          <span className="w-[14px]" />
          <TypeTile type={f.type} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-[13.5px] text-danger line-through decoration-danger/50">{f.name}</p>
            <p className="text-[12.5px] text-danger">Will be dropped, with its data</p>
          </div>
          <button type="button" onClick={() => onRestore(f)} className="flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium text-text hover:bg-hover">
            <RotateCcw size={12} /> Restore
          </button>
        </li>
      ))}
    </ul>
  );
}
