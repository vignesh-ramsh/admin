import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, EyeOff, ListFilter, Maximize2 } from "lucide-react";
import type { SchemaField } from "@engine/api/types";
import { cn } from "../../lib/cn";
import { copyText } from "../../lib/hooks";
import { plainValue, shortId } from "../../lib/format";
import type { Row } from "../../data/db";
import { Checkbox } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { useToast } from "../../ui/Toast";
import { alignRight, CellEditor, CellView, INLINE_EDITABLE, TypeGlyph } from "./cells";

export type Density = "compact" | "comfortable";

export interface GridHandle {
  focus: () => void;
}

interface Props {
  rows: Row[];
  loaded: number;
  onLoadMore: () => void;
  columns: SchemaField[];
  widths: Record<string, number>;
  onResize: (name: string, w: number) => void;
  sort: { field: string; desc: boolean } | null;
  onSort: (field: string, desc: boolean | null) => void;
  density: Density;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  openRowId: string | null;
  onOpen: (id: string) => void;
  onEdit: (id: string, field: SchemaField, value: unknown) => void;
  readOnly: boolean;
  onOpenRef: (table: string, id: string) => void;
  onHide: (name: string) => void;
  onFilter: (f: SchemaField) => void;
}

const SEL_W = 44;
const ID_W = 116;

export const DataGrid = forwardRef<GridHandle, Props>(function DataGrid(p, ref) {
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLTableRowElement>(null);
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);
  const [editing, setEditing] = useState<{ seed?: string } | null>(null);
  const [menu, setMenu] = useState<{ el: HTMLElement; f: SchemaField } | null>(null);
  const rowH = p.density === "compact" ? 34 : 44;
  const shown = p.rows.slice(0, p.loaded);
  const totalW = SEL_W + ID_W + p.columns.reduce((s, c) => s + (p.widths[c.name] ?? 160), 0);

  useImperativeHandle(ref, () => ({
    focus: () => {
      scroller.current?.focus();
      setActive((a) => a ?? { r: 0, c: 0 });
    },
  }));

  // Infinite scroll — the same cursor paging list_rows does, 50 at a time.
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && p.onLoadMore(), { root: scroller.current, rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [p.onLoadMore, p.loaded, p.rows.length]);

  // Keep the active cell in view (scroll-padding keeps it clear of the sticky parts).
  useEffect(() => {
    if (!active) return;
    scroller.current?.querySelector(`[data-cell="${active.r}:${active.c}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  // A new result set invalidates the cursor position.
  useEffect(() => {
    setActive((a) => (a && a.r < p.rows.length ? a : null));
    setEditing(null);
  }, [p.rows]);

  const activeRow = active ? shown[active.r] : undefined;
  const activeField = active && active.c >= 0 ? p.columns[active.c] : undefined;
  const canEdit = (f?: SchemaField) => !!f && !p.readOnly && INLINE_EDITABLE.has(f.type);

  const move = (dr: number, dc: number) =>
    setActive((a) => {
      const base = a ?? { r: 0, c: 0 };
      const r = Math.max(0, Math.min(shown.length - 1, base.r + dr));
      const c = Math.max(-1, Math.min(p.columns.length - 1, base.c + dc));
      if (r >= p.loaded - 5) p.onLoadMore();
      return { r, c };
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || !shown.length) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    if (k === "ArrowDown") { e.preventDefault(); mod ? setActive((a) => ({ r: shown.length - 1, c: a?.c ?? 0 })) : move(1, 0); }
    else if (k === "ArrowUp") { e.preventDefault(); mod ? setActive((a) => ({ r: 0, c: a?.c ?? 0 })) : move(-1, 0); }
    else if (k === "ArrowRight") { e.preventDefault(); move(0, 1); }
    else if (k === "ArrowLeft") { e.preventDefault(); move(0, -1); }
    else if (k === "Home") { e.preventDefault(); setActive((a) => ({ r: a?.r ?? 0, c: -1 })); }
    else if (k === "End") { e.preventDefault(); setActive((a) => ({ r: a?.r ?? 0, c: p.columns.length - 1 })); }
    else if (k === "PageDown") { e.preventDefault(); move(12, 0); }
    else if (k === "PageUp") { e.preventDefault(); move(-12, 0); }
    else if (k === "Enter" && activeRow) { e.preventDefault(); p.onOpen(activeRow.id); }
    else if (k === " " && activeRow) { e.preventDefault(); p.onToggle(activeRow.id); }
    else if (k === "F2" && canEdit(activeField)) { e.preventDefault(); setEditing({}); }
    else if (mod && k.toLowerCase() === "c" && activeRow) {
      e.preventDefault();
      const text = activeField ? plainValue(activeField, activeRow[activeField.name]) : activeRow.id;
      copyText(text).then((ok) => ok && toast.info("Copied", text.length > 60 ? text.slice(0, 60) + "…" : text));
    } else if ((k === "Backspace" || k === "Delete") && activeRow && canEdit(activeField) && !activeField!.required) {
      e.preventDefault();
      p.onEdit(activeRow.id, activeField!, null);
    } else if (k.length === 1 && !mod && !e.altKey && canEdit(activeField) && activeField!.type !== "SELECT" && activeField!.type !== "BOOLEAN" && activeField!.type !== "DATE") {
      e.preventDefault();
      setEditing({ seed: k });
    }
  };

  const startResize = (name: string, startW: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const onMove = (ev: PointerEvent) => p.onResize(name, Math.max(80, Math.min(640, startW + ev.clientX - x0)));
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const allSel = shown.length > 0 && shown.every((r) => p.selected.has(r.id));
  const someSel = !allSel && shown.some((r) => p.selected.has(r.id));
  const th = "sticky top-0 z-20 h-9 border-b border-r border-border bg-sunken text-left text-[12.5px] font-medium text-text-muted last:border-r-0";

  return (
    <div
      ref={scroller}
      role="grid"
      aria-rowcount={p.rows.length}
      aria-colcount={p.columns.length + 1}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={() => !active && shown.length && setActive({ r: 0, c: 0 })}
      className="grid-scroll scrollbar-thin relative min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-none"
      style={{ scrollPaddingTop: 40, scrollPaddingLeft: SEL_W + ID_W }}
    >
      <table className="border-separate border-spacing-0 text-[13px]" style={{ width: totalW, tableLayout: "fixed" }}>
        <colgroup>
          <col style={{ width: SEL_W }} />
          <col style={{ width: ID_W }} />
          {p.columns.map((c) => <col key={c.name} style={{ width: p.widths[c.name] ?? 160 }} />)}
        </colgroup>
        <thead>
          <tr>
            <th className={cn(th, "left-0 z-30 px-0")} style={{ position: "sticky" }}>
              {!p.readOnly && (
                <div className="flex justify-center">
                  <Checkbox checked={allSel} indeterminate={someSel} onChange={p.onToggleAll} label="Select all loaded rows" />
                </div>
              )}
            </th>
            <th className={cn(th, "z-30 px-3 shadow-[1px_0_0_var(--border)]")} style={{ position: "sticky", left: SEL_W }}>
              <SortButton label="id" field="id" sort={p.sort} onSort={p.onSort} />
            </th>
            {p.columns.map((c) => (
              <th key={c.name} className={cn(th, "group relative px-0")} aria-sort={p.sort?.field === c.name ? (p.sort.desc ? "descending" : "ascending") : "none"}>
                <div className={cn("flex h-full items-center gap-1 pl-3 pr-1", alignRight(c) && "flex-row-reverse pl-1 pr-3")}>
                  <SortButton label={c.name} field={c.name} type={c.type} sort={p.sort} onSort={p.onSort} right={alignRight(c)} required={c.required} />
                  <button type="button" aria-label={`${c.name} column menu`} onClick={(e) => setMenu({ el: e.currentTarget, f: c })} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-faint opacity-0 hover:bg-active hover:text-text focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                    <ChevronDown size={13} />
                  </button>
                </div>
                <span role="separator" aria-label={`Resize ${c.name}`} onPointerDown={startResize(c.name, p.widths[c.name] ?? 160)} onDoubleClick={() => p.onResize(c.name, 0)} className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize after:absolute after:inset-y-1.5 after:left-[3px] after:w-0.5 after:rounded after:bg-accent-action after:opacity-0 hover:after:opacity-100" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, r) => {
            const sel = p.selected.has(row.id);
            const isOpen = p.openRowId === row.id;
            const bg = isOpen ? "bg-[color-mix(in_oklab,var(--accent-action)_10%,var(--surface))]" : sel ? "bg-[color-mix(in_oklab,var(--accent-action)_7%,var(--surface))]" : "bg-surface group-hover/row:bg-[color-mix(in_oklab,var(--text)_3%,var(--surface))]";
            const td = cn("border-b border-r border-border p-0 last:border-r-0", bg);
            return (
              <tr key={row.id} aria-rowindex={r + 2} aria-selected={sel} className={cn("group/row", row.__flash === true && "animate-flash")} style={{ height: rowH }}>
                <td className={cn(td, "sticky left-0 z-10")}>
                  {isOpen && <span className="absolute inset-y-0 left-0 w-[3px] bg-accent-action" aria-hidden="true" />}
                  {!p.readOnly && (
                    <div className="flex justify-center">
                      <Checkbox checked={sel} onChange={() => p.onToggle(row.id)} label={`Select row ${shortId(row.id)}`} />
                    </div>
                  )}
                </td>
                <td
                  data-cell={`${r}:-1`}
                  className={cn(td, "sticky z-10 shadow-[1px_0_0_var(--border)]", active?.r === r && active.c === -1 && "shadow-[inset_0_0_0_2px_var(--accent-action)]")}
                  style={{ left: SEL_W }}
                  onClick={() => setActive({ r, c: -1 })}
                >
                  <button type="button" onClick={() => p.onOpen(row.id)} className="group/id flex h-full w-full items-center justify-between gap-1 px-3 text-left font-mono text-[12px] text-text-muted hover:text-accent-700 dark:hover:text-accent-300" title="Open row (↵)">
                    {shortId(row.id)}
                    <Maximize2 size={12} className="opacity-0 group-hover/row:opacity-60 group-hover/id:opacity-100" />
                  </button>
                </td>
                {p.columns.map((c, ci) => {
                  const isActive = active?.r === r && active.c === ci;
                  return (
                    <td
                      key={c.name}
                      data-cell={`${r}:${ci}`}
                      role="gridcell"
                      aria-selected={isActive}
                      onClick={() => setActive({ r, c: ci })}
                      onDoubleClick={() => {
                        setActive({ r, c: ci });
                        if (c.type === "BOOLEAN" && canEdit(c)) p.onEdit(row.id, c, !row[c.name]);
                        else if (canEdit(c)) setEditing({});
                        else p.onOpen(row.id);
                      }}
                      className={cn(td, "relative", isActive && "shadow-[inset_0_0_0_2px_var(--accent-action)]")}
                    >
                      {isActive && editing ? (
                        <CellEditor
                          field={c}
                          initial={editing.seed ?? row[c.name]}
                          onCancel={() => { setEditing(null); scroller.current?.focus(); }}
                          onCommit={(v, mv) => {
                            setEditing(null);
                            if (JSON.stringify(v) !== JSON.stringify(row[c.name] ?? null)) p.onEdit(row.id, c, v);
                            scroller.current?.focus();
                            if (mv === "down") move(1, 0);
                            if (mv === "right") move(0, 1);
                            if (mv === "left") move(0, -1);
                          }}
                        />
                      ) : (
                        <div className={cn("flex h-full items-center overflow-hidden whitespace-nowrap px-3 [&>*]:truncate", alignRight(c) && "justify-end")}>
                          <CellView field={c} row={row} onOpenRef={p.onOpenRef} />
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
          {p.loaded < p.rows.length && (
            <tr ref={sentinel}>
              <td colSpan={p.columns.length + 2} className="h-10 px-3 text-[12.5px] text-text-faint">Loading more…</td>
            </tr>
          )}
        </tbody>
      </table>

      {menu && (
        <Popover anchor={menu.el} open onClose={() => setMenu(null)} width={220} title={menu.f.name} className="p-1">
          <MenuItem icon={<ArrowUp size={14} />} onSelect={() => { p.onSort(menu.f.name, false); setMenu(null); }}>Sort ascending</MenuItem>
          <MenuItem icon={<ArrowDown size={14} />} onSelect={() => { p.onSort(menu.f.name, true); setMenu(null); }}>Sort descending</MenuItem>
          <MenuItem icon={<ListFilter size={14} />} onSelect={() => { p.onFilter(menu.f); setMenu(null); }}>Filter by {menu.f.name}</MenuItem>
          <MenuSep />
          <MenuItem icon={<EyeOff size={14} />} onSelect={() => { p.onHide(menu.f.name); setMenu(null); }}>Hide column</MenuItem>
        </Popover>
      )}
    </div>
  );
});

function SortButton({ label, field, type, sort, onSort, right, required }: { label: string; field: string; type?: string; sort: Props["sort"]; onSort: Props["onSort"]; right?: boolean; required?: boolean }) {
  const on = sort?.field === field;
  return (
    <button
      type="button"
      onClick={() => onSort(field, !on ? false : sort!.desc ? null : true)}
      title={`Sort by ${label}`}
      className={cn("flex min-w-0 flex-1 items-center gap-1.5 py-2 hover:text-text", right && "flex-row-reverse", on && "text-text")}
    >
      {type && <TypeGlyph type={type} size={12} />}
      <span className="truncate font-mono text-[12px]">{label}</span>
      {required && <span className="text-danger" aria-label="required">*</span>}
      {on && (sort!.desc ? <ArrowDown size={12} className="shrink-0 text-accent-700 dark:text-accent-300" /> : <ArrowUp size={12} className="shrink-0 text-accent-700 dark:text-accent-300" />)}
    </button>
  );
}
