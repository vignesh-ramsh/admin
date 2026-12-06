import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Code2, Download, FileCode2, Lock, MoreHorizontal, PanelLeftOpen, Pencil, Plus, RefreshCw, Rows3, Save, SearchX, Table2, Trash2, Upload, X } from "lucide-react";
import type { SchemaField } from "@engine/api/types";
import { cn } from "../../lib/cn";
import { formatNumber, plainValue, plural } from "../../lib/format";
import { isEditableTarget, useBelowLg, useBelowXl, useLocalState, usePhone } from "../../lib/hooks";
import { CURRENT_USER, rowId, type Row } from "../../data/db";
import { useWorkspace, fileKey } from "../../data/workspace";
import { Badge } from "../../ui/Badge";
import { Button, IconButton, Kbd } from "../../ui/Button";
import { SearchInput } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Segmented } from "../../ui/Tabs";
import { Sheet } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { usePageCrumb } from "../../shell/crumbs";
import { NOW } from "../../lib/format";
import { CellView, defaultWidth } from "./cells";
import { ColumnsMenu, type ColumnState } from "./Columns";
import { DataGrid, type Density, type GridHandle } from "./DataGrid";
import { AddFilter, FilterChip, newCondition } from "./Filters";
import { ApiDialog, BulkEditDialog, DeleteDialog, ExportDialog, ImportDialog } from "./DataDialogs";
import { EMPTY_QUERY, getRows, newRowId, runQuery, setRows, subtitleField, SYSTEM_COLUMNS, titleField, toApiFilters, useRows, useTables, type Condition, type Query, type TableInfo } from "./model";
import { RowPanel } from "./RowPanel";
import { addJob, focusStore, trashRows, trashStore, untrash, TRASH_DAYS } from "../../data/admin";
import { TableExplorer } from "./TableExplorer";

interface SavedView {
  id: string;
  name: string;
  query: Query;
}

const c = (field: string, op: string, value: unknown): Condition => ({ id: Math.random(), field, op, value });
function builtinViews(table: string): SavedView[] {
  const all = { id: "all", name: "All rows", query: EMPTY_QUERY };
  if (table === "employee")
    return [
      all,
      { id: "eng", name: "Active engineers", query: { search: "", sort: { field: "joined_on", desc: true }, conditions: [c("status", "in", ["Active"]), c("department", "eq", rowId("department", 0))] } },
      { id: "remote", name: "Remote staff", query: { search: "", sort: null, conditions: [c("is_remote", "eq", true)] } },
      { id: "new", name: "Joined this year", query: { search: "", sort: { field: "joined_on", desc: true }, conditions: [c("joined_on", "gte", "2026-01-01")] } },
    ];
  if (table === "leave_request") return [all, { id: "pending", name: "Pending approval", query: { search: "", sort: { field: "from_date", desc: false }, conditions: [c("status", "in", ["Pending"])] } }];
  if (table === "deal") return [all, { id: "open", name: "Open pipeline", query: { search: "", sort: { field: "amount", desc: true }, conditions: [c("stage", "not_in", ["Won", "Lost"])] } }];
  return [all];
}

const PAGE = 50;
const sameQuery = (a: Query, b: Query) =>
  a.search.trim() === b.search.trim() &&
  JSON.stringify(a.sort) === JSON.stringify(b.sort) &&
  JSON.stringify(a.conditions.map(({ field, op, value }) => [field, op, value])) === JSON.stringify(b.conditions.map(({ field, op, value }) => [field, op, value]));

export function DataBrowser() {
  const { dataTable, openTable, pendingRow, clearPendingRow, pendingDialog, clearPendingDialog, openSchema, go } = useWorkspace();
  const tables = useTables();
  const toast = useToast();
  const phone = usePhone();
  const belowLg = useBelowLg();
  const belowXl = useBelowXl();
  const table: TableInfo = tables.find((t) => t.table === dataTable) ?? tables[0];
  const rows = useRows(table.table);

  const [explorer, setExplorer] = useLocalState("proto-explorer", true);
  const [pinned, setPinned] = useLocalState<string[]>("proto-pins", ["employee", "leave_request"]);
  const [density, setDensity] = useLocalState<Density>("proto-density", "compact");
  const [colStates, setColStates] = useLocalState<Record<string, ColumnState>>("proto-cols", {});
  const [customViews, setCustomViews] = useLocalState<Record<string, SavedView[]>>("proto-views", {});
  const [queries, setQueries] = useState<Record<string, Query>>({});
  const [activeView, setActiveView] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "api" | "export" | "import" | "bulk" | "delete">(null);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [tablesPop, setTablesPop] = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const filterBtn = useRef<HTMLButtonElement>(null);
  const tablesBtn = useRef<HTMLButtonElement>(null);
  const saveViewBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const grid = useRef<GridHandle>(null);

  usePageCrumb(
    <>
      <Table2 size={14} className="text-text-faint" />
      <span className="font-mono">{table.table}</span>
    </>,
    [table.table],
  );

  const views = useMemo(() => [...builtinViews(table.table), ...(customViews[table.table] ?? [])], [table.table, customViews]);
  const viewId = activeView[table.table] ?? "all";
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const query = queries[table.table] ?? view.query;
  const setQuery = (q: Query) => setQueries((s) => ({ ...s, [table.table]: q }));
  const viewDirty = !sameQuery(query, view.query);

  // Columns: schema order, `list: false` hidden by default, system columns available but off.
  const allCols: SchemaField[] = useMemo(() => [...table.fields.filter((f) => f.type !== "TABLE" && f.type !== "UUID"), ...SYSTEM_COLUMNS], [table.fields]);
  const defaultCols: ColumnState = useMemo(() => ({ order: allCols.map((f) => f.name), hidden: allCols.filter((f) => f.list === false).map((f) => f.name), widths: {} }), [allCols]);
  const colState = colStates[table.table] ?? defaultCols;
  const setColState = (s: ColumnState) => setColStates((m) => ({ ...m, [table.table]: s }));
  const columns = useMemo(() => {
    const ordered = [...colState.order.map((n) => allCols.find((f) => f.name === n)), ...allCols.filter((f) => !colState.order.includes(f.name))].filter(Boolean) as SchemaField[];
    return ordered.filter((f) => !colState.hidden.includes(f.name));
  }, [allCols, colState]);
  const widths = useMemo(() => Object.fromEntries(allCols.map((f) => [f.name, colState.widths[f.name] || defaultWidth(f)])), [allCols, colState.widths]);

  const result = useMemo(() => runQuery(rows, [...table.fields], query), [rows, table.fields, query]);
  const order = useMemo(() => result.map((r) => r.id), [result]);

  useEffect(() => {
    setLoaded(PAGE);
    setSelected(new Set());
  }, [table.table, query]);
  useEffect(() => {
    setOpenRow(null);
  }, [table.table]);
  useEffect(() => {
    if (pendingDialog) {
      setDialog(pendingDialog);
      clearPendingDialog();
    }
    if (pendingRow) {
      setOpenRow(pendingRow);
      clearPendingRow();
    }
  }, [pendingRow, clearPendingRow, pendingDialog, clearPendingDialog]);

  // Page-level keys. Bare letters never fire while typing.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "f") { e.preventDefault(); setFilterOpen(true); }
      else if (e.key === "n" && !table.readOnly && table.applied) { e.preventDefault(); setOpenRow("new"); }
      else if (e.key === "[") { e.preventDefault(); belowLg ? setTablesPop((v) => !v) : setExplorer(!explorer); }
      else if (e.key === "Escape" && selected.size && !openRow) setSelected(new Set());
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [table, belowLg, explorer, setExplorer, selected.size, openRow]);

  const loadMore = useCallback(() => setLoaded((n) => (n < result.length ? n + PAGE : n)), [result.length]);

  const stamp = { updated_at: NOW.toISOString(), updated_by: CURRENT_USER.name };
  const editCell = (id: string, f: SchemaField, value: unknown) => {
    const before = getRows(table.table);
    const prev = before.find((r) => r.id === id);
    setRows(table.table, before.map((r) => (r.id === id ? { ...r, [f.name]: value, ...stamp } : r)));
    const tf = titleField(table);
    toast.success(`Updated ${f.name}`, `${prev && tf ? plainValue(tf, prev[tf.name]) : id.slice(0, 8)}: ${plainValue(f, prev?.[f.name]) || "empty"} → ${plainValue(f, value) || "empty"}`, { label: "Undo", run: () => setRows(table.table, before) });
  };

  const saveRow = (values: Row, opts: { another?: boolean }) => {
    const before = getRows(table.table);
    if (openRow === "new" || (values as Record<string, unknown>).__duplicate) {
      const { __duplicate: _d, ...clean } = values as Record<string, unknown>;
      void _d;
      const row = { ...clean, id: newRowId(), created_at: NOW.toISOString(), created_by: CURRENT_USER.name, ...stamp, __flash: true } as Row;
      setRows(table.table, [row, ...before]);
      setQuery({ ...EMPTY_QUERY, sort: null });
      toast.success(`${table.stem} created`, undefined, { label: "Undo", run: () => setRows(table.table, before) });
      if (opts.another) {
        setOpenRow(null);
        requestAnimationFrame(() => setOpenRow("new"));
      } else setOpenRow(row.id);
      return;
    }
    setRows(table.table, before.map((r) => (r.id === values.id ? { ...values, ...stamp } : r)));
    toast.success("Changes saved", undefined, { label: "Undo", run: () => setRows(table.table, before) });
  };

  const doDelete = (ids: string[]) => {
    const before = getRows(table.table);
    const trashed = trashRows(table.table, before.filter((r) => ids.includes(r.id)));
    setRows(table.table, before.filter((r) => !ids.includes(r.id)));
    setSelected(new Set());
    if (openRow && ids.includes(openRow)) setOpenRow(null);
    setDialog(null);
    toast.success(`${plural(ids.length, "row")} moved to Trash`, `Restorable for ${TRASH_DAYS} days.`, {
      label: "Undo",
      run: () => {
        // Only what's still in Trash comes back (it may have been restored from the Trash page already),
        // in its old place, without undoing edits made since.
        const still = new Set(trashStore.get().filter((t) => trashed.includes(t.id)).map((t) => t.row.id));
        if (!still.size) return toast.info("Already restored", "Nothing left in Trash to bring back.");
        const now = getRows(table.table);
        const cur = new Map(now.map((r) => [r.id, r]));
        const was = new Set(before.map((r) => r.id));
        setRows(table.table, [...now.filter((r) => !was.has(r.id)), ...before.flatMap((r) => (cur.has(r.id) ? [cur.get(r.id)!] : still.has(r.id) ? [r] : []))]);
        untrash(trashed);
      },
    });
  };

  const sortLabel = query.sort ? `${query.sort.field} ${query.sort.desc ? "↓" : "↑"}` : null;
  const readOnly = table.readOnly;
  const panelRow = openRow && openRow !== "new" ? rows.find((r) => r.id === openRow) ?? null : null;
  const panelOpen = openRow === "new" || !!panelRow;
  const docked = panelOpen && !belowXl;

  const panel = panelOpen && (
    <RowPanel
      key={openRow === "new" ? "new" : "row"}
      table={table}
      tables={tables}
      row={panelRow}
      isNew={openRow === "new"}
      order={order}
      onClose={() => { setOpenRow(null); requestAnimationFrame(() => grid.current?.focus()); }}
      onNavigate={setOpenRow}
      onSave={saveRow}
      onDelete={(id) => { setDeleteIds([id]); setDialog("delete"); }}
      onOpenFiltered={(t, field, id) => {
        setQueries((s) => ({ ...s, [t]: { search: "", sort: null, conditions: [{ id: Date.now(), field, op: "eq", value: id }] } }));
        openTable(t);
      }}
      onEditSchema={() => openSchema(fileKey(table.file))}
    />
  );

  const explorerEl = (
    <TableExplorer
      tables={tables}
      active={table.table}
      onSelect={(t) => { openTable(t); setTablesPop(false); }}
      pinned={pinned}
      onTogglePin={(t) => setPinned((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]))}
      onHide={belowLg ? undefined : () => setExplorer(false)}
      autoFocus={belowLg}
    />
  );

  return (
    <div className="flex min-h-0 flex-1">
      {!belowLg && explorer && <aside className="w-[248px] shrink-0 border-r border-border bg-surface">{explorerEl}</aside>}

      <section className="flex min-w-0 flex-1 flex-col">
        {/* Table header */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-3 py-2.5 sm:px-4">
          {(belowLg || !explorer) && (
            <Button ref={tablesBtn} variant="secondary" icon={belowLg ? <Table2 size={14} /> : <PanelLeftOpen size={14} />} onClick={() => (belowLg ? setTablesPop((v) => !v) : setExplorer(true))} className="max-sm:max-w-[55vw]">
              {belowLg ? <span className="truncate font-mono">{table.table}</span> : "Tables"}
              {belowLg && <ChevronDown size={13} className="text-text-faint" />}
            </Button>
          )}
          <div className="flex min-w-0 items-center gap-2 max-lg:hidden">
            <h1 className="truncate text-[17px] font-semibold tracking-[-0.01em]">{table.stem}</h1>
            <span className="font-mono text-[12.5px] text-text-faint">{table.plugin}.{table.table}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 max-sm:hidden">
            {table.audit && <Badge tone="accent">audited</Badge>}
            {table.child && <Badge tone="info">child table</Badge>}
            {table.system && <Badge tone="neutral"><Lock size={10} /> system</Badge>}
            {!table.applied && <Badge tone="warning" dot>not migrated</Badge>}
          </div>
          <div className="ml-auto flex items-center gap-1.5">
            {!phone && <Button variant="ghost" icon={<FileCode2 size={14} />} onClick={() => openSchema(fileKey(table.file))}>Schema</Button>}
            {!phone && <Button variant="ghost" icon={<Code2 size={14} />} onClick={() => setDialog("api")}>API</Button>}
            <IconButton ref={moreBtn} label="More" icon={<MoreHorizontal size={16} />} onClick={() => setMoreOpen((v) => !v)} />
            {!readOnly && table.applied && (
              <Button variant="primary" icon={<Plus size={15} />} kbd="N" onClick={() => setOpenRow("new")}>
                <span className="max-sm:hidden">New row</span>
              </Button>
            )}
          </div>
        </div>

        {readOnly ? (
          <div className="flex items-center gap-3 border-b border-border bg-info-bg px-4 py-2 text-[13px] text-info">
            <Lock size={14} className="shrink-0" />
            <span className="flex-1"><strong>{table.table}</strong> belongs to {table.plugin} and is read-only here, so nothing bypasses its own validation.</span>
            <Button size="xs" variant="secondary" onClick={() => go("users")}>Open its screen</Button>
          </div>
        ) : null}

        {!table.applied ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-warning-bg text-warning"><Table2 size={22} /></span>
            <h2 className="text-[16px] font-semibold">{table.stem} hasn't been migrated yet</h2>
            <p className="max-w-sm text-[13px] text-text-muted">The schema file exists on disk, but the table isn't in the database. Review and apply it to start adding rows.</p>
            <Button variant="primary" icon={<FileCode2 size={14} />} onClick={() => openSchema(fileKey(table.file))}>Review in Schema Builder</Button>
          </div>
        ) : (
          <>
            {/* Views */}
            <div className="scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-3 pt-1.5 sm:px-4">
              {views.map((v) => {
                const on = v.id === view.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => { setActiveView((s) => ({ ...s, [table.table]: v.id })); setQueries((s) => { const n = { ...s }; delete n[table.table]; return n; }); }}
                    className={cn("relative flex h-8 shrink-0 items-center gap-1.5 rounded-t-md px-2.5 text-[13px] font-medium max-sm:h-10", on ? "text-text" : "text-text-muted hover:text-text")}
                  >
                    {v.name}
                    {on && viewDirty && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
                    {on && <span className="absolute inset-x-1.5 -bottom-px h-0.5 rounded-full bg-accent-action" />}
                  </button>
                );
              })}
              {viewDirty && (
                <span className="ml-1 flex shrink-0 items-center gap-1">
                  <Button ref={saveViewBtn} size="xs" variant="ghost" icon={<Save size={13} />} onClick={() => setSaveViewOpen(true)}>Save view</Button>
                  <Button size="xs" variant="ghost" onClick={() => setQueries((s) => { const n = { ...s }; delete n[table.table]; return n; })}>Reset</Button>
                </span>
              )}
            </div>

            {/* Toolbar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2 sm:px-4">
              <SearchInput inputRef={searchRef} value={query.search} onChange={(v) => setQuery({ ...query, search: v })} placeholder={`Search ${table.table}…`} kbd="/" className="w-full sm:w-60" onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); grid.current?.focus(); } }} />
              <div className={cn("flex min-w-0 items-center gap-1.5", phone ? "scrollbar-none w-full flex-nowrap overflow-x-auto" : "flex-1 flex-wrap")}>
                {query.conditions.map((cd) => (
                  <FilterChip
                    key={cd.id}
                    field={[...table.fields, ...SYSTEM_COLUMNS].find((f) => f.name === cd.field)}
                    cond={cd}
                    onChange={(n) => setQuery({ ...query, conditions: query.conditions.map((x) => (x.id === cd.id ? n : x)) })}
                    onRemove={() => setQuery({ ...query, conditions: query.conditions.filter((x) => x.id !== cd.id) })}
                  />
                ))}
                <AddFilter fields={[...table.fields, ...SYSTEM_COLUMNS]} btnRef={filterBtn} open={filterOpen} setOpen={setFilterOpen} onAdd={(cd) => setQuery({ ...query, conditions: [...query.conditions, cd] })} compact={phone && query.conditions.length > 0} />
                {sortLabel && (
                  <span className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border-strong pl-2 text-[12.5px] text-text-muted max-sm:h-10">
                    Sorted by <span className="font-mono text-text">{sortLabel}</span>
                    <button type="button" aria-label="Clear sort" onClick={() => setQuery({ ...query, sort: null })} className="flex h-full w-7 items-center justify-center text-text-faint hover:text-text"><X size={12} /></button>
                  </span>
                )}
                {(query.conditions.length > 0 || query.search) && (
                  <button type="button" onClick={() => setQuery({ ...query, search: "", conditions: [] })} className="shrink-0 px-1 text-[12.5px] text-text-faint hover:text-text">Clear all</button>
                )}
              </div>
              {!phone && (
                <div className="ml-auto flex items-center gap-1.5">
                  <ColumnsMenu all={allCols} state={colState} onChange={setColState} onReset={() => setColStates((m) => { const n = { ...m }; delete n[table.table]; return n; })} compact={belowXl} />
                  <Segmented label="Row density" value={density} onChange={setDensity} items={[{ value: "compact", label: <Rows3 size={14} />, title: "Compact rows" }, { value: "comfortable", label: <Table2 size={14} />, title: "Comfortable rows" }]} />
                  <IconButton label="Refresh" icon={<RefreshCw size={15} />} onClick={() => toast.info("Up to date", `${plural(rows.length, "row")} in ${table.table}`)} />
                </div>
              )}
            </div>

            {/* Body */}
            <div className="relative flex min-h-0 flex-1">
              <div className="flex min-w-0 flex-1 flex-col">
                {result.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-active text-text-faint"><SearchX size={20} /></span>
                    <p className="text-[15px] font-semibold">{rows.length ? "No rows match this view" : `${table.stem} has no rows yet`}</p>
                    <p className="max-w-sm text-[13px] text-text-muted">{rows.length ? `${plural(rows.length, "row")} in the table; none pass ${query.conditions.length ? plural(query.conditions.length, "filter") : "the search"}.` : "Add the first one, or import a CSV."}</p>
                    <div className="mt-1 flex gap-2">
                      {rows.length ? <Button onClick={() => setQuery({ ...query, search: "", conditions: [] })}>Clear filters</Button> : <Button icon={<Upload size={14} />} onClick={() => setDialog("import")}>Import</Button>}
                      {!readOnly && <Button variant="primary" icon={<Plus size={14} />} onClick={() => setOpenRow("new")}>New row</Button>}
                    </div>
                  </div>
                ) : phone ? (
                  <CardList table={table} rows={result.slice(0, loaded)} total={result.length} onOpen={setOpenRow} onMore={loadMore} openId={openRow} />
                ) : (
                  <DataGrid
                    ref={grid}
                    rows={result}
                    loaded={loaded}
                    onLoadMore={loadMore}
                    columns={columns}
                    widths={widths}
                    onResize={(n, w) => setColState({ ...colState, widths: { ...colState.widths, [n]: w } })}
                    sort={query.sort}
                    onSort={(field, desc) => setQuery({ ...query, sort: desc === null ? null : { field, desc } })}
                    density={density}
                    selected={selected}
                    onToggle={(id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
                    onToggleAll={() => setSelected((s) => { const ids = result.slice(0, loaded).map((r) => r.id); return ids.every((i) => s.has(i)) ? new Set() : new Set(ids); })}
                    openRowId={openRow}
                    onOpen={setOpenRow}
                    onEdit={editCell}
                    readOnly={readOnly}
                    onOpenRef={(t, id) => openTable(t, id)}
                    onHide={(n) => setColState({ ...colState, hidden: [...colState.hidden, n] })}
                    onFilter={(f) => setQuery({ ...query, conditions: [...query.conditions, newCondition(f)] })}
                  />
                )}

                {!phone && (
                  <div className="flex h-8 shrink-0 items-center gap-4 border-t border-border bg-surface px-4 text-[12px] text-text-faint">
                    <span className="tnum">
                      <span className="text-text-muted">{formatNumber(Math.min(loaded, result.length))}</span> of {formatNumber(result.length)} rows{result.length !== rows.length && ` · ${formatNumber(rows.length)} in table`}
                    </span>
                    <span className="ml-auto hidden items-center gap-3 lg:flex">
                      <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd><Kbd>←</Kbd><Kbd>→</Kbd> move</span>
                      <span className="flex items-center gap-1"><Kbd>F2</Kbd> or type to edit</span>
                      <span className="flex items-center gap-1"><Kbd>↵</Kbd> open</span>
                      <span className="flex items-center gap-1"><Kbd>Space</Kbd> select</span>
                    </span>
                  </div>
                )}
              </div>

              {docked && <aside className="w-[min(480px,42%)] shrink-0 border-l border-border">{panel}</aside>}

              {/* Bulk bar */}
              {selected.size > 0 && !readOnly && (
                <div className="absolute bottom-12 left-1/2 z-30 flex max-w-[calc(100%-24px)] animate-slide-up items-center gap-1 rounded-xl bg-surface p-1.5 shadow-float" style={{ transform: "translateX(-50%)" }}>
                  <span className="px-2 text-[13px] font-medium tnum">{selected.size} selected</span>
                  {selected.size < result.length && (
                    <Button size="xs" variant="ghost" onClick={() => setSelected(new Set(result.map((r) => r.id)))}>Select all {formatNumber(result.length)}</Button>
                  )}
                  <span className="mx-1 h-5 w-px bg-border" />
                  <Button size="xs" variant="ghost" icon={<Pencil size={13} />} onClick={() => setDialog("bulk")}>Edit</Button>
                  <Button size="xs" variant="ghost" icon={<Download size={13} />} onClick={() => setDialog("export")}>Export</Button>
                  <Button size="xs" variant="danger-ghost" icon={<Trash2 size={13} />} onClick={() => { setDeleteIds([...selected]); setDialog("delete"); }}>Delete</Button>
                  <IconButton size="xs" label="Clear selection (Esc)" icon={<X size={14} />} onClick={() => setSelected(new Set())} />
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {panelOpen && !docked && (
        <Sheet label="Row" onClose={() => setOpenRow(null)} width={540}>
          {panel}
        </Sheet>
      )}

      {belowLg && (
        <PopoverTables anchor={tablesBtn.current} open={tablesPop} onClose={() => setTablesPop(false)}>
          {explorerEl}
        </PopoverTables>
      )}

      <Popover anchor={moreBtn.current} open={moreOpen} onClose={() => setMoreOpen(false)} placement="bottom-end" width={230} title="Table actions" className="p-1">
        {!readOnly && <MenuItem icon={<Upload size={14} />} onSelect={() => { setMoreOpen(false); setDialog("import"); }}>Import CSV…</MenuItem>}
        <MenuItem icon={<Download size={14} />} onSelect={() => { setMoreOpen(false); setDialog("export"); }}>Export…</MenuItem>
        <MenuSep />
        <MenuItem icon={<Code2 size={14} />} onSelect={() => { setMoreOpen(false); setDialog("api"); }}>Copy view as API call</MenuItem>
        <MenuItem icon={<FileCode2 size={14} />} onSelect={() => { setMoreOpen(false); openSchema(fileKey(table.file)); }}>Edit schema</MenuItem>
      </Popover>

      <Popover anchor={saveViewBtn.current} open={saveViewOpen} onClose={() => setSaveViewOpen(false)} width={280} title="Save view">
        <form
          className="flex flex-col gap-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!viewName.trim()) return;
            const v: SavedView = { id: `v${Date.now()}`, name: viewName.trim(), query };
            setCustomViews((m) => ({ ...m, [table.table]: [...(m[table.table] ?? []), v] }));
            setActiveView((s) => ({ ...s, [table.table]: v.id }));
            setQueries((s) => { const n = { ...s }; delete n[table.table]; return n; });
            setViewName("");
            setSaveViewOpen(false);
            toast.success(`View “${v.name}” saved`);
          }}
        >
          <label htmlFor="view-name" className="text-[13px] font-medium">Name this view</label>
          <input id="view-name" autoFocus value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="e.g. Pune engineering" className="h-8 rounded-md border border-border-strong bg-surface px-2.5 text-base outline-none focus:border-accent-500 sm:text-[13px]" />
          <p className="text-[12px] text-text-faint">Saves filters, search and sort.</p>
          <Button type="submit" variant="primary" size="xs" className="self-end">Save view</Button>
        </form>
      </Popover>

      {dialog === "api" && <ApiDialog table={table.table} filters={toApiFilters(query.conditions)} search={query.search.trim().split(/\s+/).filter(Boolean)} orderBy={[query.sort ? `${query.sort.desc ? "-" : ""}${query.sort.field}` : "-id"]} onClose={() => setDialog(null)} />}
      {dialog === "export" && <ExportDialog table={table.table} matching={result.length} selected={selected.size} visibleCols={columns.length} allCols={allCols.length} onClose={() => setDialog(null)} onStart={(s, info) => { setDialog(null); const job = addJob({ table: table.table, direction: "Export", format: info.format, fields: (info.allColumns ? allCols : columns).map((f) => f.name), filters: toApiFilters(query.conditions), total: info.count }); toast.info("Export queued", s, { label: "View job", run: () => { focusStore.set({ kind: "job", id: job.id }); go("data-jobs"); } }); }} />}
      {dialog === "import" && <ImportDialog table={table} fields={table.fields} onClose={() => setDialog(null)} onDone={(s, info) => { setDialog(null); const job = addJob({ table: table.table, direction: "Import", status: info.failed ? "CompletedWithErrors" : "Completed", file: info.file, import_type: info.mode, on_error: "skip", mapping: info.mapping, total: info.total, processed: info.total, failed: info.failed, errors: info.errors.map((e) => ({ row_number: e.row, error: e.message, raw: e.raw })), started_at: NOW.toISOString(), finished_at: NOW.toISOString() }); toast.success("Import committed", s, { label: info.failed ? "See errors" : "View job", run: () => { focusStore.set({ kind: "job", id: job.id }); go("data-jobs"); } }); }} />}
      {dialog === "bulk" && (
        <BulkEditDialog
          fields={table.fields}
          count={selected.size}
          onClose={() => setDialog(null)}
          onApply={(f, v) => {
            const before = getRows(table.table);
            setRows(table.table, before.map((r) => (selected.has(r.id) ? { ...r, [f.name]: v, ...stamp } : r)));
            toast.success(`${plural(selected.size, "row")} updated`, `${f.name} → ${plainValue(f, v) || "empty"}`, { label: "Undo", run: () => setRows(table.table, before) });
            setDialog(null);
            setSelected(new Set());
          }}
        />
      )}
      {dialog === "delete" && <DeleteDialog count={deleteIds.length} table={table.table} onClose={() => setDialog(null)} onConfirm={() => doDelete(deleteIds)} />}
    </div>
  );
}

function PopoverTables({ anchor, open, onClose, children }: { anchor: HTMLElement | null; open: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} width={300} title="Tables" className="h-[min(520px,70vh)]">
      <div className="h-[min(520px,70vh)] max-sm:h-[70dvh]">{children}</div>
    </Popover>
  );
}

/* Phones: a row is a card — title, key facts, tap to open. */
function CardList({ table, rows, total, onOpen, onMore, openId }: { table: TableInfo; rows: Row[]; total: number; onOpen: (id: string) => void; onMore: () => void; openId: string | null }) {
  const tf = titleField(table);
  const sf = subtitleField(table);
  const facts = table.fields.filter((f) => f.list !== false && f !== tf && f !== sf && ["SELECT", "REFERENCE", "DATE", "DECIMAL", "BOOLEAN"].includes(f.type)).slice(0, 4);
  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-3">
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onOpen(r.id)} className={cn("w-full rounded-xl border bg-surface p-3 text-left shadow-card active:bg-hover", openId === r.id ? "border-accent-500" : "border-border")}>
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{tf ? plainValue(tf, r[tf.name]) || "Untitled" : r.id.slice(0, 8)}</span>
                <span className="shrink-0 font-mono text-[12px] text-text-faint">{r.id.slice(0, 6)}</span>
              </div>
              {sf && <p className="truncate text-[13px] text-text-muted">{plainValue(sf, r[sf.name])}</p>}
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                {facts.map((f) => (
                  <div key={f.name} className="min-w-0">
                    <dt className="font-mono text-[11.5px] text-text-faint">{f.name}</dt>
                    <dd className="truncate text-[13px]"><CellView field={f} row={r} /></dd>
                  </div>
                ))}
              </dl>
            </button>
          </li>
        ))}
      </ul>
      {rows.length < total ? (
        <Button className="mt-3 w-full" onClick={onMore}>Load more · {formatNumber(total - rows.length)} left</Button>
      ) : (
        <p className="py-4 text-center text-[12.5px] text-text-faint">{plural(total, "row")}</p>
      )}
    </div>
  );
}
