import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, EyeOff, ListFilter, Maximize2, Pin, PinOff } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { stepOf } from "../../lib/neighbour";
import { cn } from "../../lib/cn";
import { copyText, useLongPress } from "../../lib/hooks";
import { shortId } from "../../lib/format";
import type { DataRow as Row } from "../../data/rows";
import { Checkbox } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { useToast } from "../../ui/Toast";
import { alignRight, CellView, TypeGlyph } from "./cells";
import { useHeaderWheel } from "./headerWheel";
import type { Sort } from "./model";
import { ScrollBars } from "./ScrollBars";

export type Density = "compact" | "comfortable";

export interface GridHandle {
  focus: () => void;
}

interface Props {
  rows: Row[];
  /** More rows exist on the server than are loaded. */
  hasMore: boolean;
  onLoadMore: () => void;
  columns: SchemaField[];
  widths: Record<string, number>;
  onResize: (name: string, w: number) => void;
  sort: Sort[];
  onSort: (field: string, desc: boolean | null) => void;
  density: Density;
  selected: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  openRowId: string | null;
  onOpen: (id: string) => void;
  readOnly: boolean;
  onOpenRef: (table: string, value: string, field?: string) => void;
  onHide: (name: string) => void;
  onFilter: (f: SchemaField) => void;
}

const SEL_W = 44;
const ID_W = 116;
const COL_W = 160;
/** The id column's own entry in the column menu. */
const ID_COLUMN = { id: "_id", name: "id", type: "UUID" } as SchemaField;

export const DataGrid = forwardRef<GridHandle, Props>(function DataGrid(p, ref) {
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLTableRowElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  useHeaderWheel(scroller, head);
  // Keyboard cursor is a row, not a cell: a click anywhere on a row opens it.
  const [active, setActive] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ el: HTMLElement; f: SchemaField } | null>(null);
  const rowH = p.density === "compact" ? 34 : 44;
  const shown = p.rows;
  // Pinned columns stay in view while the grid scrolls sideways. Temporary on purpose: kept only while this grid is
  // on screen (it is rebuilt for each table), never saved with the view. The id column starts pinned, as it always was.
  const [pinnedNames, setPinnedNames] = useState<string[]>([]);
  const pinned = useMemo(() => new Set(pinnedNames), [pinnedNames]);
  const [idPinned, setIdPinned] = useState(true);
  const width = (c: SchemaField) => p.widths[c.name] ?? COL_W;
  // A pinned column moves to the front: the first one right after the checkbox and id columns, each later one next to
  // the column pinned before it. The sticky offsets add up from there.
  const pinnedCols = useMemo(() => pinnedNames.map((n) => p.columns.find((c) => c.name === n)).filter((c): c is SchemaField => !!c), [pinnedNames, p.columns]);
  const ordered = useMemo(() => [...pinnedCols, ...p.columns.filter((c) => !pinned.has(c.name))], [p.columns, pinned, pinnedCols]);
  const left = new Map<string, number>();
  let edge = SEL_W;
  if (idPinned) { left.set("id", edge); edge += ID_W; }
  for (const c of pinnedCols) { left.set(c.name, edge); edge += width(c); }
  // The right edge of the last pinned column gets the divider line.
  const lastPinned = pinnedCols.length ? pinnedCols[pinnedCols.length - 1].name : idPinned ? "id" : null;
  const isPinned = (name: string) => (name === "id" ? idPinned : pinned.has(name));
  const togglePin = (name: string) => {
    if (name === "id") { setIdPinned((v) => !v); return; }
    setPinnedNames((cur) => (cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name]));
  };
  // Holding a header pins or unpins its column, by touch or with the mouse (the column menu does the same).
  const holdBind = useLongPress(togglePin, true);
  const totalW = SEL_W + ID_W + p.columns.reduce((s, c) => s + width(c), 0);

  useImperativeHandle(ref, () => ({
    focus: () => {
      scroller.current?.focus();
      setActive((a) => a ?? 0);
    },
  }));

  // Infinite scroll — the next list_rows page (50 rows) is fetched when the last row nears.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !p.hasMore) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && p.onLoadMore(), { root: scroller.current, rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [p.onLoadMore, p.hasMore, p.rows.length]);

  useEffect(() => {
    if (active === null) return;
    scroller.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // A new result set invalidates the cursor position.
  useEffect(() => {
    setActive((a) => (a !== null && a < p.rows.length ? a : null));
  }, [p.rows.length]);

  // Follow the pop-up's next / previous row so the cursor is where the user left off.
  useEffect(() => {
    if (!p.openRowId) return;
    const i = shown.findIndex((r) => r.id === p.openRowId);
    if (i >= 0) setActive(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.openRowId]);

  const activeRow = active !== null ? shown[active] : undefined;
  const move = (d: number) =>
    setActive((a) => {
      const r = Math.max(0, Math.min(shown.length - 1, (a ?? 0) + d));
      if (p.hasMore && r >= shown.length - 5) p.onLoadMore();
      return r;
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!shown.length || stepOf(e)) return; // Shift with an arrow goes to another table
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    if (k === "ArrowDown") { e.preventDefault(); mod ? setActive(shown.length - 1) : move(1); }
    else if (k === "ArrowUp") { e.preventDefault(); mod ? setActive(0) : move(-1); }
    else if (k === "Home") { e.preventDefault(); setActive(0); }
    else if (k === "End") { e.preventDefault(); setActive(shown.length - 1); }
    else if (k === "PageDown") { e.preventDefault(); move(12); }
    else if (k === "PageUp") { e.preventDefault(); move(-12); }
    else if (k === "Enter" && activeRow) { e.preventDefault(); p.onOpen(activeRow.id); }
    else if (k === " " && activeRow && !p.readOnly) { e.preventDefault(); p.onToggle(activeRow.id); }
    else if (mod && k.toLowerCase() === "c" && activeRow) {
      e.preventDefault();
      copyText(activeRow.id).then((ok) => ok && toast.info("Row id copied", activeRow.id));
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
    <div className="relative flex min-h-0 flex-1 flex-col">
    <div
      ref={scroller}
      role="grid"
      aria-rowcount={p.rows.length}
      aria-colcount={p.columns.length + 1}
      aria-label="Rows. Click a row or press Enter to open it."
      tabIndex={0}
      onKeyDown={onKeyDown}
      onFocus={() => active === null && shown.length && setActive(0)}
      className="grid-scroll scrollbar-none relative min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-none"
      style={{ scrollPaddingTop: 40 }}
    >
      <table className="border-separate border-spacing-0 text-[13px]" style={{ width: totalW, tableLayout: "fixed" }}>
        <colgroup>
          <col style={{ width: SEL_W }} />
          <col style={{ width: ID_W }} />
          {ordered.map((c) => <col key={c.name} style={{ width: width(c) }} />)}
        </colgroup>
        <thead ref={head}>
          <tr>
            <th className={cn(th, "left-0 z-30 px-0")} style={{ position: "sticky" }}>
              {!p.readOnly && (
                <div className="flex justify-center">
                  <Checkbox checked={allSel} indeterminate={someSel} onChange={p.onToggleAll} label="Select all loaded rows" />
                </div>
              )}
            </th>
            <th className={cn(th, "group px-0", idPinned && "z-30", lastPinned === "id" && "shadow-[1px_0_0_var(--border)]", "select-none")} style={idPinned ? { position: "sticky", left: SEL_W } : undefined} {...holdBind("id")}>
              <div className="flex h-full items-center gap-1 pl-3 pr-1">
                <SortButton label="id" field="id" sort={p.sort} onSort={p.onSort} />
                {idPinned && <Pin size={11} className="shrink-0 text-accent-700 dark:text-accent-300" aria-label="Pinned" />}
                <button type="button" aria-label="id column menu" onClick={(e) => setMenu({ el: e.currentTarget, f: ID_COLUMN })} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-faint opacity-0 hover:bg-active hover:text-text focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100">
                  <ChevronDown size={13} />
                </button>
              </div>
            </th>
            {ordered.map((c) => (
              <th key={c.name} {...holdBind(c.name)} className={cn(th, "group relative px-0", pinned.has(c.name) && "z-30", lastPinned === c.name && "shadow-[1px_0_0_var(--border)]", "select-none")} style={pinned.has(c.name) ? { position: "sticky", left: left.get(c.name) } : undefined} aria-sort={ariaSort(p.sort, c.name)}>
                <div className={cn("flex h-full items-center gap-1 pl-3 pr-1", alignRight(c) && "flex-row-reverse pl-1 pr-3")}>
                  <SortButton label={c.name} field={c.name} type={c.type} sort={p.sort} onSort={p.onSort} right={alignRight(c)} required={c.required} />
                  {pinned.has(c.name) && <Pin size={11} className="shrink-0 text-accent-700 dark:text-accent-300" aria-label="Pinned" />}
                  <button type="button" aria-label={`${c.name} column menu`} onClick={(e) => setMenu({ el: e.currentTarget, f: c })} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-faint opacity-0 hover:bg-active hover:text-text focus-visible:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                    <ChevronDown size={13} />
                  </button>
                </div>
                <span role="separator" aria-label={`Resize ${c.name}`} onPointerDown={startResize(c.name, width(c))} onDoubleClick={() => p.onResize(c.name, 0)} className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize after:absolute after:inset-y-1.5 after:left-[3px] after:w-0.5 after:rounded after:bg-accent-action after:opacity-0 hover:after:opacity-100" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, r) => {
            const sel = p.selected.has(row.id);
            const isOpen = p.openRowId === row.id;
            const isActive = active === r;
            const bg = isOpen ? "bg-[color-mix(in_oklab,var(--accent-action)_10%,var(--surface))]" : sel ? "bg-[color-mix(in_oklab,var(--accent-action)_7%,var(--surface))]" : "bg-surface group-hover/row:bg-[color-mix(in_oklab,var(--text)_3%,var(--surface))]";
            const td = cn("border-b border-r border-border p-0 last:border-r-0", bg);
            return (
              <tr
                key={row.id}
                data-row={r}
                aria-rowindex={r + 2}
                aria-selected={sel}
                onClick={() => { setActive(r); p.onOpen(row.id); }}
                className={cn("group/row cursor-pointer", row.__flash === true && "animate-flash")}
                style={{ height: rowH }}
              >
                <td className={cn(td, "sticky left-0 z-10 cursor-default")} onClick={(e) => e.stopPropagation()}>
                  {(isOpen || isActive) && <span className={cn("absolute inset-y-0 left-0 w-[3px]", isOpen ? "bg-accent-action" : "bg-border-strong")} aria-hidden="true" />}
                  {!p.readOnly && (
                    <div className="flex justify-center">
                      <Checkbox checked={sel} onChange={() => p.onToggle(row.id)} label={`Select row ${shortId(row.id)}`} />
                    </div>
                  )}
                </td>
                <td className={cn(td, idPinned && "sticky z-10", lastPinned === "id" && "shadow-[1px_0_0_var(--border)]")} style={idPinned ? { left: SEL_W } : undefined}>
                  <span className="flex h-full w-full items-center justify-between gap-1 px-3 font-mono text-[12px] text-text-muted group-hover/row:text-accent-700 dark:group-hover/row:text-accent-300" title="Open row (↵)">
                    {shortId(row.id)}
                    <Maximize2 size={12} className="opacity-0 group-hover/row:opacity-70" />
                  </span>
                </td>
                {ordered.map((c) => (
                  <td key={c.name} role="gridcell" className={cn(td, pinned.has(c.name) ? "sticky z-10" : "relative", lastPinned === c.name && "shadow-[1px_0_0_var(--border)]")} style={pinned.has(c.name) ? { left: left.get(c.name) } : undefined}>
                    <div className={cn("flex h-full items-center overflow-hidden whitespace-nowrap px-3 [&>*]:truncate", alignRight(c) && "justify-end")}>
                      <CellView field={c} row={row} onOpenRef={p.onOpenRef} />
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
          {p.hasMore && (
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
          {menu.f.name !== "id" && <MenuItem icon={<ListFilter size={14} />} onSelect={() => { p.onFilter(menu.f); setMenu(null); }}>Filter by {menu.f.name}</MenuItem>}
          <MenuSep />
          <MenuItem icon={isPinned(menu.f.name) ? <PinOff size={14} /> : <Pin size={14} />} onSelect={() => { togglePin(menu.f.name); setMenu(null); }}>{isPinned(menu.f.name) ? "Unpin column" : "Pin column"}</MenuItem>
          {menu.f.name !== "id" && <MenuItem icon={<EyeOff size={14} />} onSelect={() => { p.onHide(menu.f.name); setMenu(null); }}>Hide column</MenuItem>}
        </Popover>
      )}
    </div>
    <ScrollBars target={scroller} />
    </div>
  );
});

const ariaSort = (sort: Sort[], field: string) => {
  const s = sort.find((x) => x.field === field);
  return s ? (s.desc ? "descending" : "ascending") : "none";
};

function SortButton({ label, field, type, sort, onSort, right, required }: { label: string; field: string; type?: string; sort: Props["sort"]; onSort: Props["onSort"]; right?: boolean; required?: boolean }) {
  const at = sort.findIndex((s) => s.field === field);
  const on = at >= 0 ? sort[at] : null;
  return (
    <button
      type="button"
      onClick={() => onSort(field, !on ? false : on.desc ? null : true)}
      title={`Sort by ${label}`}
      className={cn("flex min-w-0 flex-1 items-center gap-1.5 py-2 hover:text-text", right && "flex-row-reverse", on && "text-text")}
    >
      {type && <TypeGlyph type={type} size={12} />}
      <span className="truncate font-mono text-[12px]">{label}</span>
      {required && <span className="text-danger" aria-label="required">*</span>}
      {on && (on.desc ? <ArrowDown size={12} className="shrink-0 text-accent-700 dark:text-accent-300" /> : <ArrowUp size={12} className="shrink-0 text-accent-700 dark:text-accent-300" />)}
      {on && sort.length > 1 && <span className="shrink-0 text-[11px] text-accent-700 tnum dark:text-accent-300" title={`Sort column ${at + 1} of ${sort.length}`}>{at + 1}</span>}
    </button>
  );
}
