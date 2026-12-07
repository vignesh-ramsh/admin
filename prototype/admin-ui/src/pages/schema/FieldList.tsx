import { useRef, useState, type DragEvent } from "react";
import { AlertCircle, ChevronDown, EyeOff, GripVertical, RotateCcw, Trash2 } from "lucide-react";
import type { SchemaField } from "@engine/api/types";
import { cn } from "../../lib/cn";
import { CATEGORY_TONE, typeMeta, typeSummary } from "../../lib/fieldTypes";
import { Badge } from "../../ui/Badge";
import { IconButton } from "../../ui/Button";
import type { Issue } from "./logic";
import type { Row } from "./rows";

export function TypeTile({ type, size = "md" }: { type: string; size?: "sm" | "md" }) {
  const m = typeMeta(type);
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-md", CATEGORY_TONE[m.category], size === "md" ? "h-7 w-7" : "h-6 w-6")} aria-hidden="true">
      <m.icon size={size === "md" ? 14 : 12} />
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
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<{ i: number; after: boolean } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editingGroup, setEditingGroup] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const fieldIdx = (id: string) => rows.findIndex((r) => r.kind === "field" && r.field.id === id);
  const issueFor = (id: string) => issues.find((x) => x.fieldId === id && x.level === "error");

  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = rows.slice();
    const [m] = next.splice(from, 1);
    next.splice(to > from ? to - 1 : to, 0, m);
    onRows(next);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (readOnly || !selectedId) return;
    const fields = rows.map((r, i) => ({ r, i })).filter((x) => x.r.kind === "field");
    const pos = fields.findIndex((x) => x.r.kind === "field" && x.r.field.id === selectedId);
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const i = fieldIdx(selectedId);
      const j = e.key === "ArrowUp" ? i - 1 : i + 2;
      if (j >= 0 && j <= rows.length) move(i, j);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const nx = fields[Math.max(0, Math.min(fields.length - 1, pos + (e.key === "ArrowDown" ? 1 : -1)))];
      if (nx && nx.r.kind === "field") onSelect(nx.r.field.id);
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      onDuplicate(selectedId);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      onRemove(selectedId);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onEnter();
    }
  };

  const dnd = (i: number) =>
    readOnly
      ? {}
      : {
          draggable: true,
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

  let hiddenUnder: string | null = null;

  return (
    <ul ref={listRef} role="listbox" aria-label="Fields" tabIndex={-1} onKeyDown={onKey} className="flex flex-col outline-none">
      {rows.map((r, i) => {
        const indicator = over && over.i === i && drag !== null && drag !== i ? (over.after ? "after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded after:bg-accent-action" : "before:absolute before:inset-x-2 before:-top-px before:h-0.5 before:rounded before:bg-accent-action") : "";
        if (r.kind === "group") {
          hiddenUnder = collapsed.has(r.key) ? r.key : null;
          const count = (() => { let c = 0; for (let k = i + 1; k < rows.length && rows[k].kind === "field"; k++) c++; return c; })();
          return (
            <li key={r.key} {...dnd(i)} className={cn("group relative mt-3 flex h-9 items-center gap-1.5 px-2 first:mt-0", drag === i && "opacity-40", indicator)}>
              {!readOnly && <GripVertical size={13} className="shrink-0 cursor-grab text-text-faint opacity-0 group-hover:opacity-100" />}
              <button type="button" aria-label={collapsed.has(r.key) ? "Expand group" : "Collapse group"} onClick={() => setCollapsed((s) => { const nx = new Set(s); if (nx.has(r.key)) nx.delete(r.key); else nx.add(r.key); return nx; })} className="flex h-6 w-6 items-center justify-center rounded text-text-faint hover:bg-hover">
                <ChevronDown size={14} className={cn("transition-transform", collapsed.has(r.key) && "-rotate-90")} />
              </button>
              {editingGroup === r.key ? (
                <input
                  autoFocus
                  defaultValue={r.name}
                  aria-label="Group name"
                  onFocus={(e) => e.target.select()}
                  onBlur={(e) => { setEditingGroup(null); const v = e.target.value.trim(); if (v && v !== r.name) onRows(rows.map((x) => (x.kind === "group" && x.key === r.key ? { ...x, name: v } : x))); }}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur(); }}
                  className="h-7 min-w-0 flex-1 rounded border border-accent-500 bg-surface px-1.5 text-[13px] font-semibold outline-none"
                />
              ) : (
                <button type="button" onDoubleClick={() => !readOnly && setEditingGroup(r.key)} title="Double-click to rename" className="min-w-0 truncate text-left text-[13px] font-semibold text-text">
                  {r.name}
                </button>
              )}
              <span className="text-[12px] text-text-faint">{count}</span>
              <span className="mx-2 h-px flex-1 bg-border" />
              {!readOnly && <IconButton size="xs" label={`Ungroup ${r.name}`} icon={<Trash2 size={12} />} onClick={() => onRows(rows.filter((_, k) => k !== i))} className="opacity-0 group-hover:opacity-100 max-md:opacity-100" />}
            </li>
          );
        }
        if (hiddenUnder) return null;
        const f = r.field;
        const sel = f.id === selectedId;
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
            onClick={() => onSelect(f.id)}
            onFocus={() => !sel && onSelect(f.id)}
            className={cn(
              "group relative flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-lg border px-2 py-1.5 outline-none transition-colors max-sm:min-h-[56px]",
              sel ? "border-accent-500 bg-selected shadow-[0_0_0_3px_color-mix(in_oklab,var(--accent-action)_14%,transparent)]" : "border-transparent hover:bg-hover",
              drag === i && "opacity-40",
              indicator,
            )}
          >
            {!readOnly && <GripVertical size={14} className="shrink-0 cursor-grab text-text-faint opacity-40 group-hover:opacity-100" aria-hidden="true" />}
            <TypeTile type={f.type} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5">
                <span className={cn("truncate font-mono text-[13.5px] font-medium", f.name ? "text-text" : "italic text-text-faint")}>{f.name || "unnamed"}</span>
                {f.required && <span className="text-danger" title="Required" aria-label="required">*</span>}
              </p>
              <p className="truncate text-[12.5px] text-text-faint">{typeSummary(f)}{f.default != null && f.default !== "" && <> · default <span className="font-mono">{String(f.default)}</span></>}</p>
            </div>
            <div className="flex shrink-0 items-center gap-1 max-sm:hidden">
              {f.unique && <Badge tone="accent">unique</Badge>}
              {f.list === false && <span title="Hidden from Data Browser's list" className="text-text-faint"><EyeOff size={13} /></span>}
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
