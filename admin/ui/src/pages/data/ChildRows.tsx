import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Pin, PinOff, Plus, Rows3, Search, Trash2 } from "lucide-react";
import { rows as rowsApi, trash as trashApi } from "@/api/endpoints";
import { actionError } from "@/api/errors";
import { keys } from "@/api/query";
import type { Row, SchemaField, TableMeta } from "@/api/types";
import { cn } from "../../lib/cn";
import { isListed } from "../../lib/fieldTypes";
import { useLongPress } from "../../lib/hooks";
import { plainValue, plural, shortId } from "../../lib/format";
import { asDataRows } from "../../data/rows";
import { loadFileNames } from "../../data/fileNames";
import { loadRefLabels, tableOfStem, useRefLabelVersion } from "../../data/refs";
import { useTable, type TableInfo } from "../../data/tables";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Input } from "../../ui/Inputs";
import { MenuItem, Popover } from "../../ui/Popover";
import { useToast } from "../../ui/Toast";
import { alignRight, CellView } from "./cells";
import { isKeyColumn } from "./model";
import { TABLE_MAX_H } from "./tableBox";
import { useHeaderWheel } from "./headerWheel";
import { ScrollBars } from "./ScrollBars";
import { ChildSheet } from "./ChildSheet";

/* The rows of a Child table field, inside the parent row they belong to: a small table with Add, Edit and Delete.
   A row is edited by clicking it. The first column is a checkbox column, with a select-all in its header, as in the
   main list; ticking any row shows a bar at the bottom of the pop-up (not of the table) with how many are selected,
   Confirm delete and Cancel. The header has Add row (solid, icon only on a phone) and a search of the rows already
   loaded. The table scrolls sideways like the main list, with a truncated id and columns that can be pinned, and
   up and down inside a box of limited height. Each change is saved on its own, at once, the way the rest of the Data
   Browser saves a row; it does not wait for the parent's own Save. A child row is `parent = <this row's id>`, listed
   newest first. */

/** The most rows listed; a table with more is opened whole (filtered to this parent) from the header. */
const LIMIT = 200;

const columnsOf = (child: TableInfo): SchemaField[] => {
  const own = child.fields.filter((f) => f.type !== "TABLE" && !isKeyColumn(f));
  const listed = own.filter(isListed);
  return listed.length ? listed : own;
};

// Column widths, as in the main list: the position/checkbox column, the id, and every other column.
const SEL_W = 44;
const ID_W = 104;
const COL_W = 160;
const ROW_H = 34;
const ROW_HOVER = "bg-surface group-hover/row:bg-[color-mix(in_oklab,var(--text)_3%,var(--surface))]";
const ROW_SELECTED = "bg-[color-mix(in_oklab,var(--accent-action)_7%,var(--surface))]";
const TH = "sticky top-0 z-20 h-8 border-b border-r border-border bg-sunken text-left text-[12px] font-medium text-text-muted";

export function ChildRows({ field, parentTable, parentId, canEdit, editing, onOpenAll, overlayHost, tables, onOpenRef, onOpenFiltered, onEditSchema }: { field: SchemaField; parentTable: string; parentId: string | null; canEdit: boolean; editing: boolean; onOpenAll: (childTable: string, parentId: string) => void; /** Where the delete-confirmation bar is drawn: the bottom of the pop-up. */ overlayHost: HTMLElement | null; tables: TableMeta[]; onOpenRef: (table: string, value: string, field?: string) => void; onOpenFiltered: (table: string, field: string, id: string) => void; onEditSchema: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  useRefLabelVersion();
  const childName = tableOfStem(field.target);
  const { table: child, loading: childLoading, error: childError } = useTable(childName ?? null);
  const [panel, setPanel] = useState<null | { id: string; seed: Row | null }>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  // Ticking a row's box is what starts a delete: the delete bar shows while anything is ticked.
  const selecting = sel.size > 0;
  const [deleting, setDeleting] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  // Pinned columns stay in view while the table scrolls sideways; the id starts pinned, as in the main list.
  const [pinnedNames, setPinnedNames] = useState<string[]>([]);
  const [idPinned, setIdPinned] = useState(true);
  const [menu, setMenu] = useState<{ el: HTMLElement; name: string } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  useHeaderWheel(scroller, head, !!parentId && !!childName && !childError);
  const rowsKey = ["row-children", parentTable, field.name, parentId] as const;
  const list = useQuery({
    queryKey: rowsKey,
    enabled: !!parentId && !!childName && !!child,
    staleTime: 15_000,
    queryFn: () => rowsApi.list({ table: childName!, filters: { parent: { eq: parentId } }, order_by: ["-id"], limit: LIMIT, with_total: true }),
  });
  const rows = useMemo(() => asDataRows(list.data?.rows ?? []), [list.data]);
  const cols = useMemo(() => (child ? columnsOf(child) : []), [child]);
  useEffect(() => {
    if (child && rows.length) {
      void loadRefLabels(child.fields, rows);
      void loadFileNames(child.fields, rows);
    }
  }, [child, rows]);

  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: rowsKey }), childName ? qc.invalidateQueries({ queryKey: keys.rows(childName) }) : undefined]);
  };
  const total = list.data?.total ?? rows.length;
  const writable = canEdit && !!child && !child.readOnly && !!parentId;

  const cancelSelecting = () => setSel(new Set());
  // A different parent row: nothing stays ticked.
  useEffect(cancelSelecting, [parentId]);
  // Esc cancels the selection first, instead of closing the whole row.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); cancelSelecting(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selecting]);
  const toggleRow = (id: string) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // The search looks at what is loaded: the id, the position and every column shown, as the user sees them.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.id.toLowerCase().includes(q) || cols.some((f) => plainValue(f, r[f.name]).toLowerCase().includes(q)));
  }, [rows, cols, query]);
  // A row the search hides cannot stay selected: Confirm delete would remove rows that are not on screen.
  useEffect(() => {
    if (!selecting) return;
    setSel((cur) => {
      const keep = new Set([...cur].filter((id) => visible.some((r) => r.id === id)));
      return keep.size === cur.size ? cur : keep;
    });
  }, [visible, selecting]);
  useEffect(() => { setSearching(false); setQuery(""); setPinnedNames([]); setIdPinned(true); setMenu(null); }, [parentId, childName]);
  const allSelected = visible.length > 0 && visible.every((r) => sel.has(r.id));
  const someSelected = !allSelected && visible.some((r) => sel.has(r.id));

  const pinnedCols = useMemo(() => pinnedNames.map((n) => cols.find((c) => c.name === n)).filter((c): c is SchemaField => !!c), [pinnedNames, cols]);
  const ordered = useMemo(() => [...pinnedCols, ...cols.filter((c) => !pinnedNames.includes(c.name))], [cols, pinnedCols, pinnedNames]);
  const left = new Map<string, number>();
  let edge = SEL_W;
  if (idPinned) { left.set("id", edge); edge += ID_W; }
  for (const c of pinnedCols) { left.set(c.name, edge); edge += COL_W; }
  // The right edge of the last pinned column gets the divider line.
  const lastPinned = pinnedCols.length ? pinnedCols[pinnedCols.length - 1].name : idPinned ? "id" : null;
  const isPinned = (name: string) => (name === "id" ? idPinned : pinnedNames.includes(name));
  const togglePin = (name: string) => {
    if (name === "id") { setIdPinned((v) => !v); return; }
    setPinnedNames((cur) => (cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name]));
  };
  // Holding a header pins or unpins its column, by touch or with the mouse (the column menu does the same).
  const holdBind = useLongPress(togglePin, true);
  const totalW = SEL_W + ID_W + cols.length * COL_W;

  const removeSelected = async () => {
    if (!childName || sel.size === 0) return;
    const ids = [...sel];
    setDeleting(true);
    try {
      const done = ids.length === 1 ? await rowsApi.remove(childName, ids[0]) : await rowsApi.removeMany(childName, ids);
      await refresh();
      cancelSelecting();
      const undo = Object.values(done.trash_ids);
      toast.success(`${plural(ids.length, "row")} moved to Trash`, "Restore them from Trash.", undo.length ? { label: "Undo", run: () => void Promise.all(undo.map((t) => trashApi.restore(t))).then(refresh).catch((e) => toast.error("Could not restore", actionError(e))) } : undefined);
    } catch (e) {
      toast.error("Could not delete", actionError(e));
    } finally {
      setDeleting(false);
    }
  };

  const heading = (
    <div className="mb-2 flex min-h-8 items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        <Rows3 size={14} className="shrink-0 text-text-faint" />
        <h3 className="text-[13px] font-semibold"><span className="font-mono">{field.name}</span></h3>
        <span className="min-w-0 text-[12.5px] text-text-faint">
          {parentId && childName && child && total > 0 ? (
            <button type="button" onClick={() => onOpenAll(childName, parentId)} title={`Open ${field.target} as a list, with this row's rows only`} className="font-medium text-accent-700 hover:underline dark:text-accent-300">{field.target}</button>
          ) : field.target}
          {parentId && child ? ` · ${list.isPending ? "loading" : plural(total, "row")}` : ""}
        </span>
      </div>
      <span className="flex shrink-0 items-center gap-1">
        {writable && <Button icon={<Plus size={14} />} onClick={() => setPanel({ id: "new", seed: null })} className="max-sm:hidden">Add row</Button>}
        {writable && <Button variant="primary" size="xs" icon={<Plus size={14} />} aria-label="Add row" title="Add row" onClick={() => setPanel({ id: "new", seed: null })} className="w-7 sm:hidden" />}
        {rows.length > 0 && (
          <IconButton size="xs" label="Search these rows" icon={<Search size={14} />} className="h-7 w-7 sm:h-8 sm:w-8" pressed={searching} onClick={() => { if (searching) setQuery(""); setSearching(!searching); }} />
        )}
      </span>
    </div>
  );

  if (!parentId) {
    return (
      <div>
        {heading}
        <p className="rounded-lg border border-dashed border-border-strong px-3 py-3 text-[13px] text-text-muted">Save this row first, then add its {field.name} rows here.</p>
      </div>
    );
  }
  if (!childName || childError) {
    return (
      <div>
        {heading}
        <p className="rounded-lg border border-dashed border-border-strong px-3 py-3 text-[13px] text-text-muted">The child table {field.target} is not available, so its rows cannot be shown.</p>
      </div>
    );
  }

  const th = (name: string, extra?: string) => cn(TH, "group relative px-0 last:border-r-0", isPinned(name) && "z-30", lastPinned === name && "shadow-[1px_0_0_var(--border)]", extra);
  const menuButton = (name: string) => (
    <button type="button" aria-label={`${name} column menu`} onClick={(e) => setMenu({ el: e.currentTarget, name })} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-text-faint hover:bg-hover hover:text-text focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
      <ChevronDown size={13} />
    </button>
  );

  return (
    <div data-no-swipe className={cn(selecting && "pb-14")}>
      {heading}
      {editing && writable && <p className="mb-2 text-[12px] text-text-faint">Changes to these rows are saved as you make them, not with this row&apos;s Save.</p>}
      {searching && (
        <div className="mb-2 flex items-center justify-start gap-2">
          <Input
            className="w-full sm:w-44"
            autoFocus
            value={query}
            aria-label={`Search the ${field.name} rows`}
            placeholder="Search these rows"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setQuery(""); setSearching(false); } }}
          />
          {query.trim() !== "" && <span className="whitespace-nowrap text-[12px] text-text-faint tnum">{visible.length} of {rows.length}</span>}
        </div>
      )}
      <div className="relative rounded-lg border border-border">
      <div ref={scroller} className={cn("scrollbar-none overflow-auto rounded-lg", TABLE_MAX_H)}>
        <table className="border-separate border-spacing-0 text-[12.5px]" style={{ width: totalW, minWidth: "100%", tableLayout: "fixed" }}>
          <colgroup>
            <col style={{ width: SEL_W }} />
            <col style={{ width: ID_W }} />
            {ordered.map((c) => <col key={c.name} style={{ width: COL_W }} />)}
          </colgroup>
          <thead ref={head}>
            <tr>
              <th scope="col" className={cn(TH, "left-0 z-30 px-0 font-mono")} style={{ position: "sticky" }}>
                <div className="flex justify-center"><Checkbox checked={allSelected} indeterminate={someSelected} onChange={() => setSel(allSelected ? new Set() : new Set(visible.map((r) => r.id)))} label="Select all rows" /></div>
              </th>
              <th scope="col" className={th("id", "select-none")} {...holdBind("id")} style={idPinned ? { position: "sticky", left: SEL_W } : undefined}>
                <div className="flex h-full items-center gap-1 pl-3 pr-1">
                  <span className="min-w-0 flex-1 truncate font-mono">id</span>
                  {idPinned && <Pin size={11} className="shrink-0 text-accent-700 dark:text-accent-300" aria-label="Pinned" />}
                  {menuButton("id")}
                </div>
              </th>
              {ordered.map((c) => (
                <th key={c.name} scope="col" className={th(c.name, "select-none")} {...holdBind(c.name)} style={pinnedNames.includes(c.name) ? { position: "sticky", left: left.get(c.name) } : undefined}>
                  <div className={cn("flex h-full items-center gap-1 pl-3 pr-1", alignRight(c) && "flex-row-reverse pl-1 pr-3")}>
                    <span className="min-w-0 flex-1 truncate font-mono" title={c.name}>{c.name}</span>
                    {pinnedNames.includes(c.name) && <Pin size={11} className="shrink-0 text-accent-700 dark:text-accent-300" aria-label="Pinned" />}
                    {menuButton(c.name)}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(childLoading || list.isPending) && <tr><td colSpan={cols.length + 2} className="px-3 py-3 text-text-faint">Loading…</td></tr>}
            {visible.map((r) => {
              const chosen = sel.has(r.id);
              const bg = chosen ? ROW_SELECTED : ROW_HOVER;
              const td = cn("border-b border-r border-border p-0 last:border-r-0", bg);
              return (
                <tr key={r.id} onClick={selecting ? () => toggleRow(r.id) : writable ? () => setPanel({ id: r.id, seed: null }) : undefined} aria-selected={selecting ? chosen : undefined} className={cn("group/row", (writable || selecting) && "cursor-pointer")} style={{ height: ROW_H }}>
                  <td className={cn(td, "sticky left-0 z-10")} onClick={(e) => e.stopPropagation()}>
                    <div className="flex justify-center"><Checkbox checked={chosen} onChange={() => toggleRow(r.id)} label={`Select row ${r.id}`} /></div>
                  </td>
                  <td className={cn(td, idPinned && "sticky z-10", lastPinned === "id" && "shadow-[1px_0_0_var(--border)]")} style={idPinned ? { left: SEL_W } : undefined}>
                    <span className="block truncate px-3 font-mono text-[12px] text-text-muted" title={r.id}>{shortId(r.id)}</span>
                  </td>
                  {ordered.map((c) => (
                    <td key={c.name} className={cn(td, pinnedNames.includes(c.name) && "sticky z-10", lastPinned === c.name && "shadow-[1px_0_0_var(--border)]")} style={pinnedNames.includes(c.name) ? { left: left.get(c.name) } : undefined}>
                      <div className={cn("flex items-center overflow-hidden whitespace-nowrap px-3 text-text-muted [&>*]:truncate", alignRight(c) && "justify-end")}>
                        <CellView field={c} row={r} />
                      </div>
                    </td>
                  ))}
                </tr>
              );
            })}
            {!list.isPending && !childLoading && rows.length === 0 && (
              <tr>
                <td colSpan={cols.length + 2} className="px-3 py-3 text-text-faint">
                  No rows yet.{writable && <> <button type="button" onClick={() => setPanel({ id: "new", seed: null })} className="font-medium text-accent-700 hover:underline dark:text-accent-300">Add the first one</button>.</>}
                </td>
              </tr>
            )}
            {rows.length > 0 && visible.length === 0 && (
              <tr><td colSpan={cols.length + 2} className="px-3 py-3 text-text-faint">No rows match &ldquo;{query.trim()}&rdquo;.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <ScrollBars target={scroller} />
      </div>
      {menu && (
        <Popover anchor={menu.el} open onClose={() => setMenu(null)} width={200} title={menu.name} className="p-1">
          <MenuItem icon={isPinned(menu.name) ? <PinOff size={14} /> : <Pin size={14} />} onSelect={() => { togglePin(menu.name); setMenu(null); }}>{isPinned(menu.name) ? "Unpin column" : "Pin column"}</MenuItem>
        </Popover>
      )}
      {selecting && overlayHost && createPortal(
        <div className="pointer-events-auto flex max-w-full animate-rise items-center gap-1 rounded-xl bg-surface p-1.5 shadow-float" role="group" aria-label="Delete selected rows">
          <span className="whitespace-nowrap px-2 text-[13px] font-medium tnum">{sel.size} selected</span>
          <span className="mx-1 h-5 w-px bg-border" />
          <Button size="xs" variant="ghost" disabled={deleting} onClick={cancelSelecting}>Cancel</Button>
          <Button size="xs" variant="danger" icon={<Trash2 size={13} />} disabled={sel.size === 0 || deleting} onClick={() => void removeSelected()}>Confirm delete</Button>
        </div>,
        overlayHost,
      )}
      {total > rows.length && (
        <p className="mt-1.5 text-[12px] text-text-faint">
          Showing the first {rows.length} of {total}.{" "}
          <button type="button" onClick={() => onOpenAll(childName, parentId)} className="font-medium text-accent-700 hover:underline dark:text-accent-300">Open all as a list</button>
        </p>
      )}
      {panel && child && parentId && (
        <ChildSheet
          child={child}
          tables={tables}
          parentId={parentId}
          id={panel.id}
          seed={panel.seed}
          order={rows.map((r) => r.id)}
          rows={rows}
          onOpen={(id, seed) => setPanel({ id, seed: seed ?? null })}
          onClose={() => setPanel(null)}
          onChanged={refresh}
          onOpenRef={onOpenRef}
          onOpenFiltered={onOpenFiltered}
          onEditSchema={onEditSchema}
        />
      )}
    </div>
  );
}
