import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearchParams } from "react-router-dom";
import { AlertCircle, Columns3, Download, FileCode2, Lock, MoreHorizontal, MoreVertical, Pencil, Plus, RefreshCw, Rows3, Save, SearchX, Star, Table2, Trash2, Upload, X } from "lucide-react";
import { rows as rowsApi, trash as trashApi, views as viewsApi } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { Row, SavedView, SchemaField, TableMeta } from "@/api/types";
import { cn } from "../../lib/cn";
import { isListable, isListed } from "../../lib/fieldTypes";
import { formatNumber, plainValue, plural } from "../../lib/format";
import { isEditableTarget, useBelowLg, useBelowXl, useLocalState, usePhone, useStepThrough } from "../../lib/hooks";
import { useWorkspace } from "../../data/workspace";
import { loadFileNames } from "../../data/fileNames";
import { loadParents } from "../../data/parents";
import { loadRefLabels, useRefLabelVersion } from "../../data/refs";
import { asDataRows, type DataRow } from "../../data/rows";
import { useTable, useTableList, type TableInfo, type TableListItem } from "../../data/tables";
import { Badge } from "../../ui/Badge";
import { Button, IconButton, Kbd } from "../../ui/Button";
import { SearchInput } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Sheet } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { usePageCrumb } from "../../shell/crumbs";
import { defaultWidth } from "./cells";
import { ColumnsMenu, type ColumnState } from "./Columns";
import { DataGrid, type Density, type GridHandle } from "./DataGrid";
import { AddFilter, FilterChip, newCondition } from "./Filters";
import { BulkEditDialog, DeleteDialog, ExportDialog, ImportDialog, UnsavedDialog, type ExportScope } from "./DataDialogs";
import { EMPTY_QUERY, isKeyColumn, queryKey, queryOfView, requestOf, sortBy, type Query } from "./model";
import { RowPanel } from "./RowPanel";
import { ItemHeader } from "../ItemHeader";
import { FilterPills } from "../kit";
import { TableExplorer } from "./TableExplorer";
import { TableList } from "./TableList";
import { ViewDialog } from "./ViewDialog";
import { actionError, loadError } from "@/api/errors";
import { sideWheel } from "../../lib/sideWheel";
import { useExport } from "../../data/exports";

const ALL_ROWS = { id: "all", name: "All rows" } as const;

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const errorText = actionError;

/* The page: `/data` is the list of tables; `/data/<table>` resolves which table the address bar names, then hands the table
   to TableView (keyed by table, so filters, selection and scroll never leak
   from one table into the next). */
export function DataBrowser() {
  const { dataTable, go } = useWorkspace();
  const list = useTableList();
  const current = useTable(dataTable);

  if (!dataTable) return <TableList />;

  return (
    <Frame tables={list.items} active={dataTable}>
      {(header) => {
        if (list.error) return <Message icon={<SearchX size={20} />} title="Could not load the tables" detail={loadError(list.error)} action={<Button onClick={() => list.refetch()}>Retry</Button>} />;
        if (list.loading) return <Message title="Loading tables…" />;
        if (!list.items.length) return <Message icon={<Table2 size={22} />} title="No tables yet" detail="A table shows up here once a schema has been migrated. Create one in the Schema Builder, then apply it." action={<Button variant="primary" icon={<FileCode2 size={14} />} onClick={() => go("schema")}>Open Schema Builder</Button>} />;
        if (!current.listed) return <Message icon={<SearchX size={20} />} title={`No table called “${dataTable}”`} detail="It may have been renamed or removed. Pick another from the list." action={<Button onClick={() => go("data")}>All tables</Button>} />;
        if (current.error) return <Message icon={<SearchX size={20} />} title="Could not load this table" detail={loadError(current.error)} action={<div className="flex gap-2"><Button onClick={() => go("data")}>All tables</Button><Button onClick={() => current.refetch()}>Retry</Button></div>} />;
        if (!current.table) return <Message title="Loading…" />;
        return <TableView key={current.table.table} table={current.table} metas={list.metas} header={header} />;
      }}
    </Frame>
  );
}

function Message({ icon, title, detail, action }: { icon?: ReactNode; title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      {icon && <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-active text-text-faint">{icon}</span>}
      <p className="text-[15px] font-semibold">{title}</p>
      {detail && <p className="max-w-sm text-[13px] text-text-muted">{detail}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/** The open table's header: back to the list, its name as a drop-down of the other tables, and its actions. */
type TableHeader = (name: string, sub: ReactNode, actions: ReactNode) => ReactNode;

function Frame({ tables, active, children }: { tables: TableListItem[]; active: string | null; children: (header: TableHeader) => ReactNode }) {
  const { openTable, go } = useWorkspace();
  const [pop, setPop] = useState(false);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      e.preventDefault();
      setPop((v) => !v);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const stepRef = useStepThrough(useMemo(() => tables.map((t) => t.table), [tables]), active, openTable);

  const explorerEl = (
    <TableExplorer
      tables={tables}
      active={active}
      onSelect={(t) => { openTable(t); setPop(false); }}
      onAll={() => go("data")}
      autoFocus
    />
  );
  const header: TableHeader = (name, sub, actions) => (
    <ItemHeader name={name} back={() => go("data")} backLabel="Back to all tables" picker={explorerEl} pickerLabel="Jump to another table" open={pop} setOpen={setPop} stepRef={stepRef} sub={sub} actions={actions} />
  );

  // min-h-0 keeps the page as tall as the window, so the grid scrolls inside it. Without it the grid grows to fit its
  // rows, its "Loading more…" row is always in view, and the whole table is fetched page after page.
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">{children(header)}</section>;
}

type Dialogs = null | "export" | "import" | "bulk" | "delete";

function TableView({ table, metas, header }: { table: TableInfo; metas: TableMeta[]; header: TableHeader }) {
  const { dataRow, openTable, openSchema, go } = useWorkspace();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const phone = usePhone();
  const wide = !useBelowLg();
  const belowXl = useBelowXl();
  useRefLabelVersion();

  const [density, setDensity] = useLocalState<Density>("arc-admin-density", "compact");
  const [colStates, setColStates] = useLocalState<Record<string, ColumnState>>("arc-admin-cols", {});
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [edits, setEdits] = useState<Query | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  // Whether the delete came from the selection bar (which can offer "all matching") or from one row's own menu.
  const [deleteFromBar, setDeleteFromBar] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  // On a phone the columns, row density and refresh controls sit behind one "more" button beside the filter.
  const [optsOpen, setOptsOpen] = useState(false);
  const [optsBtn, setOptsBtn] = useState<HTMLButtonElement | null>(null);
  const colsOpen = useState(false);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [viewName, setViewName] = useState("");
  const [viewShared, setViewShared] = useState(false);
  const [viewMenu, setViewMenu] = useState(false);
  /** The view form: null when closed, else the view being edited ("new" for none yet). */
  const [viewForm, setViewForm] = useState<SavedView | "new" | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seed, setSeed] = useState<Row | null>(null);
  const [newKey, setNewKey] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  /** How many fields of the open row pop-up hold edits that are not saved (0: nothing to lose). */
  const panelDirty = useRef(0);
  /** Saves the open pop-up's form and closes it; filled in by the RowPanel. Resolves false when nothing was saved. */
  const panelSave = useRef<(() => Promise<boolean>) | null>(null);
  /** The unsaved-changes prompt: how many fields it is about, or null when it is not showing. */
  const [leaving, setLeaving] = useState<number | null>(null);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const filterBtn = useRef<HTMLButtonElement>(null);
  const saveViewBtn = useRef<HTMLButtonElement>(null);
  const viewMenuBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const grid = useRef<GridHandle>(null);

  usePageCrumb(
    <>
      <Table2 size={14} className="text-text-faint" />
      <span className="font-mono">{table.table}</span>
    </>,
    [table.table],
  );

  /* ---------- views ---------- */
  const viewsQuery = useQuery({ queryKey: keys.views(table.table), queryFn: () => viewsApi.list(table.table), staleTime: 30_000, enabled: table.applied });
  const savedViews = viewsQuery.data?.views ?? [];
  const wantedId = activeViewId ?? viewsQuery.data?.default_id ?? ALL_ROWS.id;
  const view = savedViews.find((v) => v.id === wantedId);
  const viewQuery = useMemo<Query>(() => (view ? queryOfView(view.query) : EMPTY_QUERY), [view]);
  const query = edits ?? viewQuery;
  const setQuery = (q: Query) => setEdits(q);
  const viewDirty = edits !== null && queryKey(edits) !== queryKey(viewQuery);
  const resetEdits = () => setEdits(null);
  const pickView = (id: string) => { setActiveViewId(id); setEdits(null); };

  // "Rows that point here" opens a table with one condition already set.
  useEffect(() => {
    const seedFilter = (location.state as { filter?: { field: string; value: string } } | null)?.filter;
    if (!seedFilter) return;
    setActiveViewId(ALL_ROWS.id);
    setEdits({ ...EMPTY_QUERY, conditions: [{ id: Date.now(), field: seedFilter.field, op: "eq", value: seedFilter.value }] });
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- columns ---------- */
  // A child table's list is about whose rows they are: its parent column comes first, its position last.
  const allCols: SchemaField[] = useMemo(() => {
    const own = table.fields.filter((f) => isListable(f.type) && !isKeyColumn(f));
    const parent = table.systemFields.filter((f) => f.name === "parent");
    return [...parent, ...own, ...table.systemFields.filter((f) => f.name !== "parent")];
  }, [table.fields, table.systemFields]);
  const defaultCols: ColumnState = useMemo(() => ({ order: allCols.map((f) => f.name), hidden: allCols.filter((f) => !isListed(f)).map((f) => f.name), widths: {} }), [allCols]);
  const colState = colStates[table.table] ?? defaultCols;
  const setColState = (s: ColumnState) => setColStates((m) => ({ ...m, [table.table]: s }));
  const columns = useMemo(() => {
    const ordered = [...colState.order.map((n) => allCols.find((f) => f.name === n)), ...allCols.filter((f) => !colState.order.includes(f.name))].filter(Boolean) as SchemaField[];
    return ordered.filter((f) => !colState.hidden.includes(f.name));
  }, [allCols, colState]);
  const widths = useMemo(() => Object.fromEntries(allCols.map((f) => [f.name, colState.widths[f.name] || defaultWidth(f)])), [allCols, colState.widths]);
  const filterFields = allCols;

  /* ---------- rows ---------- */
  const debouncedSearch = useDebounced(query.search, 250);
  const request = useMemo(() => requestOf({ ...query, search: debouncedSearch }), [query, debouncedSearch]);
  const ready = table.applied && (viewsQuery.isSuccess || viewsQuery.isError);
  const rowsQuery = useInfiniteQuery({
    queryKey: keys.rowsQuery(table.table, request),
    queryFn: ({ pageParam }) => rowsApi.list({ table: table.table, ...request, after: pageParam, with_total: pageParam === null }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const rows: DataRow[] = useMemo(() => asDataRows((rowsQuery.data?.pages ?? []).flatMap((p) => p.rows)), [rowsQuery.data]);
  const first = rowsQuery.data?.pages[0];
  const total = first?.total ?? null;
  const totalCapped = !!first?.total_capped;
  const order = useMemo(() => rows.map((r) => r.id), [rows]);
  const filtered = request.filters !== null || request.search.length > 0;

  useEffect(() => {
    if (!rows.length) return;
    void loadRefLabels(table.fields, rows);
    void loadFileNames(table.fields, rows);
    if (table.child) void loadParents(table.parentTables, rows);
  }, [rows, table.fields, table.child, table.parentTables]);
  useEffect(() => {
    setSelected(new Set());
  }, [request]);

  const loadMore = useCallback(() => {
    if (rowsQuery.hasNextPage && !rowsQuery.isFetchingNextPage) void rowsQuery.fetchNextPage();
  }, [rowsQuery]);
  const refreshRows = () => qc.invalidateQueries({ queryKey: keys.rows(table.table) });

  /* ---------- the open row ---------- */
  const isNewRow = dataRow === "new";
  const listed = !isNewRow && dataRow ? rows.find((r) => r.id === dataRow) : undefined;
  const rowQuery = useQuery({
    queryKey: keys.row(table.table, dataRow ?? ""),
    queryFn: () => rowsApi.get(table.table, dataRow!),
    enabled: !!dataRow && !isNewRow,
    placeholderData: listed,
    staleTime: 10_000,
  });
  const panelRow: DataRow | null = rowQuery.data ? { ...rowQuery.data, id: String(rowQuery.data.id) } : null;
  const panelOpen = isNewRow || !!dataRow;
  const openRow = (id: string | null) => openTable(table.table, id);
  /** A reference chip clicked: that row of the table it points at (or, for a reference to another column, the rows with that value). */
  const openRef = (t: string, value: string, field?: string) => openTable(t, field && field !== "id" ? null : value, null, field && field !== "id" ? { field, value } : null);
  /** A new row. In a child table opened with one parent's rows only (its filter says `parent is …`), it starts in that parent. */
  const startNew = () => {
    const parent = table.child ? (request.filters?.parent as { eq?: unknown } | undefined)?.eq : undefined;
    setSeed(typeof parent === "string" ? { parent } : null);
    openRow("new");
  };
  /** Close the row pop-up now, whatever it holds. */
  const closePanelNow = () => {
    panelDirty.current = 0;
    setLeaving(null);
    setSeed(null);
    openRow(null);
    requestAnimationFrame(() => grid.current?.focus());
  };
  /** The pop-up was dismissed (outside click, Esc, the X): with unsaved edits, ask what to do with them first. */
  const closePanel = () => {
    if (panelDirty.current > 0) setLeaving(panelDirty.current);
    else closePanelNow();
  };
  const saveAndLeave = async () => {
    setLeaveSaving(true);
    try {
      await panelSave.current?.();
    } finally {
      setLeaveSaving(false);
      // Saved: the pop-up has closed itself. Not saved (a field needs attention, or the server said no): back
      // to the form, which shows what is wrong.
      setLeaving(null);
    }
  };

  // ?dialog=import|export, from a link elsewhere.
  useEffect(() => {
    const d = params.get("dialog");
    if (d === "import" || d === "export") {
      setDialog(d);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "f") { e.preventDefault(); setFilterOpen(true); }
      else if (e.key === "n" && !table.readOnly && table.applied) { e.preventDefault(); startNew(); }
      else if (e.key === "Escape" && selected.size && !panelOpen) { setSelected(new Set()); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  /* ---------- writes ---------- */
  const saveRow = async (values: Row, opts: { another?: boolean; close?: boolean }): Promise<boolean> => {
    const creating = !values.id;
    const previous = panelRow;
    try {
      const saved = await rowsApi.save(table.table, values);
      await Promise.all([refreshRows(), qc.invalidateQueries({ queryKey: keys.row(table.table, saved.id) })]);
      if (creating) {
        toast.success(`${table.stem} created`);
        setSeed(null);
        if (opts.close) closePanelNow();
        else if (opts.another) {
          setNewKey((n) => n + 1);
          openRow("new");
        } else openRow(saved.id);
      } else {
        const undo = previous ? Object.fromEntries(Object.keys(values).filter((k) => k !== "id").map((k) => [k, previous[k] ?? null])) : null;
        toast.success("Changes saved", undefined, undo ? { label: "Undo", run: () => void rowsApi.save(table.table, { id: values.id, ...undo }).then(() => { void refreshRows(); void qc.invalidateQueries({ queryKey: keys.row(table.table, String(values.id)) }); }).catch((e) => toast.error("Could not undo", errorText(e))) } : undefined);
        if (opts.close) closePanelNow();
      }
      return true;
    } catch (e) {
      toast.error("Could not save", errorText(e));
      return false;
    }
  };

  /** Undo of a delete: the server named the Trash entries it just made, so exactly those come back. */
  const restoreDeleted = async (trashIds: string[]) => {
    try {
      const results = await Promise.allSettled(trashIds.map((id) => trashApi.restore(id)));
      const restored = results.filter((r) => r.status === "fulfilled").length;
      void refreshRows();
      if (!restored) return toast.info("Already restored", "Nothing left in Trash to bring back.");
      toast.success(`${plural(restored, "row")} restored`);
    } catch (e) {
      toast.error("Could not restore", errorText(e));
    }
  };

  const doDelete = async (ids: string[], every: boolean) => {
    setBusy(true);
    try {
      let count = ids.length;
      let trashIds: Record<string, string> = {};
      if (every) {
        const done = await rowsApi.removeByFilter(table.table, request.filters, request.search.length ? request.search : null);
        count = done.count;
        trashIds = done.trash_ids;
      } else if (ids.length === 1) trashIds = (await rowsApi.remove(table.table, ids[0])).trash_ids;
      else trashIds = (await rowsApi.removeMany(table.table, ids)).trash_ids;
      const undoIds = Object.values(trashIds);
      setSelected(new Set());
      setDialog(null);
      if (dataRow && ids.includes(dataRow)) { panelDirty.current = 0; openRow(null); }
      void refreshRows();
      toast.success(`${plural(count, "row")} moved to Trash`, "Restore them from Trash.", undoIds.length ? { label: "Undo", run: () => void restoreDeleted(undoIds) } : undefined);
    } catch (e) {
      toast.error("Could not delete", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const bulkEdit = async (f: SchemaField, value: unknown, every: boolean) => {
    setBusy(true);
    try {
      const patch = { [f.name]: value };
      const ids = [...selected];
      const before = new Map(rows.filter((r) => selected.has(r.id)).map((r) => [r.id, r[f.name] ?? null]));
      const count = every ? (await rowsApi.saveByFilter(table.table, request.filters, request.search.length ? request.search : null, patch)).count : (await rowsApi.saveMany(table.table, ids, patch)).count;
      setDialog(null);
      setSelected(new Set());
      void refreshRows();
      const groups = new Map<string, { value: unknown; ids: string[] }>();
      if (!every) for (const [id, v] of before) { const k = JSON.stringify(v); groups.set(k, { value: v, ids: [...(groups.get(k)?.ids ?? []), id] }); }
      const undoable = !every && groups.size > 0 && groups.size <= 10;
      toast.success(`${plural(count, "row")} updated`, `${f.name} → ${plainValue(f, value) || "empty"}`, undoable ? { label: "Undo", run: () => void Promise.all([...groups.values()].map((g) => rowsApi.saveMany(table.table, g.ids, { [f.name]: g.value }))).then(refreshRows).catch((e) => toast.error("Could not undo", errorText(e))) } : undefined);
    } catch (e) {
      toast.error("Could not update", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const exportRows = useExport();
  const startExport = async (o: { format: "csv" | "xlsx"; scope: ExportScope; allColumns: boolean }) => {
    setBusy(true);
    try {
      const scope = o.scope;
      const filters = scope === "selected" ? { id: { in: [...selected] } } : scope === "view" ? request.filters : null;
      const search = scope === "view" ? request.search : null;
      await exportRows({ table: table.table, fields: ["id", ...(o.allColumns ? allCols : columns).map((f) => f.name).filter((n) => n !== "id")], format: o.format, filters, search, order_by: request.order_by }, scope === "all" ? "every row" : scope === "selected" ? plural(selected.size, "row") : "this view");
      setDialog(null);
    } catch (e) {
      toast.error("Could not start the export", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** Saves a view and opens it: a new one, or `existing` with what changed. */
  const saveView = async (v: { name: string; shared: boolean; query: Query; existing?: SavedView }) => {
    if (!v.name) return;
    setBusy(true);
    try {
      const scope = v.shared ? "shared" : "personal";
      // A save replaces the whole view, its default flag too. Kept only within the same scope: a personal default must
      // not become everyone's by being shared.
      const is_default = v.existing?.scope === scope && v.existing.is_default;
      const saved = await viewsApi.save({ table: table.table, name: v.name, query: requestOf(v.query), scope, view_id: v.existing?.id, is_default });
      await qc.invalidateQueries({ queryKey: keys.views(table.table) });
      setActiveViewId(saved.id);
      setEdits(null);
      setViewName("");
      setSaveViewOpen(false);
      setViewForm(null);
      toast.success(`View “${saved.name}” saved`);
    } catch (e) {
      toast.error("Could not save the view", errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const setDefaultView = async (id: string | null) => {
    setViewMenu(false);
    try {
      await viewsApi.setDefault(table.table, id);
      await qc.invalidateQueries({ queryKey: keys.views(table.table) });
      toast.success(id ? "Default view set" : "Default view cleared");
    } catch (e) {
      toast.error("Could not change the default", errorText(e));
    }
  };
  const deleteView = async () => {
    if (!view) return;
    setViewMenu(false);
    try {
      await viewsApi.remove(view.id);
      await qc.invalidateQueries({ queryKey: keys.views(table.table) });
      pickView(ALL_ROWS.id);
      toast.success(`View “${view.name}” deleted`);
    } catch (e) {
      toast.error("Could not delete the view", errorText(e));
    }
  };

  /* ---------- render ---------- */
  const readOnly = table.readOnly;
  const sortLabel = query.sort.map((s) => `${s.field} ${s.desc ? "↓" : "↑"}`).join(", ");
  const matchingLabel = total === null ? "" : `${formatNumber(total)}${totalCapped ? "+" : ""}`;
  const toggleId = (id: string) => { setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  // Rows the server can act on in all: only when the count is exact (a capped count is "more than", not a number).
  const matchingAll = total !== null && !totalCapped ? total : null;
  const allViewTab = { id: ALL_ROWS.id, name: ALL_ROWS.name };
  const tabs = [allViewTab, ...savedViews.map((v) => ({ id: v.id, name: v.name }))];
  const activeTab = tabs.some((t) => t.id === wantedId) ? wantedId : ALL_ROWS.id;

  /* The same pieces, arranged twice: the desktop page and the small-screen one. */
  const badges = (
    <>
      {table.audit && <Badge tone="accent">audited</Badge>}
      {table.child && <Badge tone="info">child table</Badge>}
      {table.system && <Badge tone="neutral"><Lock size={10} /> system</Badge>}
      {!table.applied && <Badge tone="warning" dot>not migrated</Badge>}
    </>
  );
  const actions = (
    <>
      {!readOnly && table.applied && (
        <Button variant="primary" icon={<Plus size={15} />} kbd="N" aria-label="New row" onClick={startNew} className="max-sm:h-8! max-sm:w-8! max-sm:px-0!">
          <span className="max-sm:hidden">New row</span>
        </Button>
      )}
      <IconButton ref={moreBtn} label="Table actions" icon={<MoreVertical size={16} />} onClick={() => setMoreOpen((v) => !v)} className="max-sm:h-8! max-sm:w-8!" />
    </>
  );
  const saveButtons = (
    <>
      {view?.editable && <Button size="xs" variant="ghost" icon={<Save size={13} />} disabled={busy} onClick={() => void saveView({ name: view.name, shared: view.scope === "shared", query, existing: view })}>Update view</Button>}
      <Button ref={saveViewBtn} size="xs" variant="ghost" icon={<Save size={13} />} onClick={() => setSaveViewOpen(true)}>Save as new</Button>
      <Button size="xs" variant="ghost" onClick={resetEdits}>Reset</Button>
    </>
  );
  const viewsFailed = viewsQuery.isError && <button type="button" onClick={() => void viewsQuery.refetch()} className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-warning hover:bg-active" title="Saved views could not be loaded. Click to try again."><AlertCircle size={13} />Saved views unavailable · Retry</button>;
  const viewActions = <IconButton ref={viewMenuBtn} size="xs" label="View actions" icon={<MoreVertical size={14} />} onClick={() => setViewMenu((v) => !v)} />;
  const searchBox = (className: string) => <SearchInput inputRef={searchRef} value={query.search} onChange={(v) => setQuery({ ...query, search: v })} placeholder={`Search ${table.table}…`} kbd="/" className={className} onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); grid.current?.focus(); } }} />;
  const chips = query.conditions.map((cd) => (
    <FilterChip
      key={cd.id}
      field={filterFields.find((f) => f.name === cd.field)}
      cond={cd}
      onChange={(n) => setQuery({ ...query, conditions: query.conditions.map((x) => (x.id === cd.id ? n : x)) })}
      onRemove={() => setQuery({ ...query, conditions: query.conditions.filter((x) => x.id !== cd.id) })}
    />
  ));
  const addFilter = <AddFilter fields={filterFields} btnRef={filterBtn} open={filterOpen} setOpen={setFilterOpen} onAdd={(cd) => setQuery({ ...query, conditions: [...query.conditions, cd] })} />;
  const sortChip = sortLabel && (
    <span className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-border-strong pl-2 text-[12.5px] text-text-muted max-sm:h-10">
      Sorted by <span className="max-w-[340px] truncate font-mono text-text max-sm:max-w-[200px]" title={sortLabel}>{sortLabel}</span>
      <button type="button" aria-label="Clear sort" onClick={() => setQuery({ ...query, sort: [] })} className="flex h-full w-7 items-center justify-center text-text-faint hover:text-text"><X size={12} /></button>
    </span>
  );
  const clearAll = (query.conditions.length > 0 || query.search) && (
    <button type="button" onClick={() => setQuery({ ...query, search: "", conditions: [] })} className="shrink-0 px-1 text-[12.5px] text-text-faint hover:text-text">Clear all</button>
  );
  const tools = (
    <>
      <ColumnsMenu all={allCols} state={colState} onChange={setColState} onReset={() => setColStates((m) => { const n = { ...m }; delete n[table.table]; return n; })} compact={belowXl} />
      <IconButton
        label={density === "comfortable" ? "Comfortable rows: on (click for compact rows)" : "Comfortable rows"}
        icon={<Rows3 size={15} />}
        pressed={density === "comfortable"}
        aria-pressed={density === "comfortable"}
        onClick={() => setDensity(density === "comfortable" ? "compact" : "comfortable")}
      />
      <IconButton label="Refresh" icon={<RefreshCw size={15} className={cn(rowsQuery.isFetching && "animate-spin")} />} onClick={() => void rowsQuery.refetch()} />
    </>
  );
  const notMigrated = <Message icon={<Table2 size={22} />} title={`${table.stem} hasn't been migrated yet`} detail="The schema file exists on disk, but the table isn't in the database. Review and apply it to start adding rows." action={<Button variant="primary" icon={<FileCode2 size={14} />} onClick={() => openSchema(`${table.plugin}/schemas/${table.stem}`)}>Review in Schema Builder</Button>} />;
  const rowsArea = (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        {rowsQuery.isError ? (
          <Message icon={<SearchX size={20} />} title="Could not load rows" detail={loadError(rowsQuery.error)} action={<Button onClick={() => void rowsQuery.refetch()}>Retry</Button>} />
        ) : rowsQuery.isPending || !ready ? (
          <Message title="Loading rows…" />
        ) : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-active text-text-faint"><SearchX size={20} /></span>
            <p className="text-[15px] font-semibold">{filtered ? "No rows match this view" : `${table.stem} has no rows yet`}</p>
            <p className="max-w-sm text-[13px] text-text-muted">{filtered ? "Nothing passes the current filters or search." : "Add the first one, or import a file."}</p>
            <div className="mt-1 flex gap-2">
              {filtered ? <Button onClick={() => setQuery({ ...query, search: "", conditions: [] })}>Clear filters</Button> : !readOnly && <Button icon={<Upload size={14} />} onClick={() => setDialog("import")}>Import</Button>}
              {!readOnly && <Button variant="primary" icon={<Plus size={14} />} onClick={startNew}>New row</Button>}
            </div>
          </div>
        ) : (
          <DataGrid
            key={table.table}
            ref={grid}
            rows={rows}
            hasMore={!!rowsQuery.hasNextPage}
            onLoadMore={loadMore}
            columns={columns}
            widths={widths}
            onResize={(n, w) => setColState({ ...colState, widths: { ...colState.widths, [n]: w } })}
            sort={query.sort}
            onSort={(field, desc) => setQuery({ ...query, sort: sortBy(query.sort, field, desc) })}
            density={density}
            selected={selected}
            onToggle={toggleId}
            onToggleAll={() => { setSelected((s) => (rows.every((r) => s.has(r.id)) ? new Set() : new Set(rows.map((r) => r.id)))); }}
            openRowId={dataRow}
            onOpen={openRow}
            readOnly={readOnly}
            onOpenRef={openRef}
            onHide={(n) => setColState({ ...colState, hidden: [...colState.hidden, n] })}
            onFilter={(f) => setQuery({ ...query, conditions: [...query.conditions, newCondition(f)] })}
          />
        )}

        {(
          <div className="flex h-8 shrink-0 items-center gap-4 border-t border-border bg-surface px-4 text-[12px] text-text-faint">
            <span className="tnum">
              Showing <span className="text-text-muted">{formatNumber(rows.length)}</span>{total !== null && <> of <span className="text-text-muted">{matchingLabel}</span></>} rows
              {rowsQuery.isFetching && !rowsQuery.isPending && " · updating…"}
            </span>
            <span className="ml-auto hidden items-center gap-3 lg:flex">
              <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
              <span className="flex items-center gap-1"><Kbd>↵</Kbd> or click to open</span>
              <span className="flex items-center gap-1"><Kbd>Space</Kbd> select</span>
            </span>
          </div>
        )}
      </div>

      {/* Bulk bar */}
      {selected.size > 0 && !readOnly && (
        <div className="absolute bottom-12 left-1/2 z-30 flex max-w-[calc(100%-24px)] animate-slide-up items-center gap-1 rounded-xl bg-surface p-1.5 shadow-float" style={{ transform: "translateX(-50%)" }}>
          <span className="px-2 text-[13px] font-medium tnum">{selected.size} selected</span>
          <span className="mx-1 h-5 w-px bg-border" />
          <Button size="xs" variant="ghost" icon={<Pencil size={13} />} onClick={() => setDialog("bulk")}>Edit</Button>
          <Button size="xs" variant="ghost" icon={<Download size={13} />} onClick={() => setDialog("export")}>Export</Button>
          <Button size="xs" variant="danger-ghost" icon={<Trash2 size={13} />} onClick={() => { setDeleteIds([...selected]); setDeleteFromBar(true); setDialog("delete"); }}>Delete</Button>
          <IconButton size="xs" label="Clear selection (Esc)" icon={<X size={14} />} onClick={() => setSelected(new Set())} />
        </div>
      )}
    </div>
  );

  const head = header(table.stem, <><span className="mr-0.5 font-mono text-[12.5px] text-text-faint">{table.plugin}.{table.table}</span>{badges}</>, actions);

  return (
    <>
      {wide ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-6 pb-5 pt-6 lg:px-8">
          {head}
          {readOnly && (
            <div className="flex items-center gap-3 rounded-lg bg-info-bg px-3 py-2 text-[13px] text-info">
              <Lock size={14} className="shrink-0" />
              <span className="flex-1"><strong>{table.table}</strong> belongs to {table.plugin} and is read-only here, so nothing bypasses its own validation.</span>
              {table.plugin === "authn" && <Button size="xs" variant="secondary" onClick={() => go("users")}>Open its screen</Button>}
            </div>
          )}
          {!table.applied ? (
            <div className="flex min-h-0 flex-1 rounded-xl border border-border bg-surface shadow-card">{notMigrated}</div>
          ) : (
            <>
              <div className="mt-1 flex items-center gap-2">
                {searchBox("w-60 shrink-0")}
                <div className="flex min-w-0 flex-1 items-center gap-1">
                  <FilterPills
                    label="Views"
                    value={activeTab}
                    onChange={pickView}
                    items={tabs.map((v) => ({
                      value: v.id,
                      label: (
                        <span className="flex items-center gap-1.5">
                          {v.name}
                          {v.id !== ALL_ROWS.id && viewsQuery.data?.default_id === v.id && <Star size={10} className="fill-current text-text-faint" aria-label="Default view" />}
                          {v.id === activeTab && viewDirty && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
                        </span>
                      ),
                    }))}
                  />
                  {viewsFailed}
                  {viewActions}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {addFilter}
                  {tools}
                </div>
              </div>
              {(query.conditions.length > 0 || !!query.search || !!sortLabel || viewDirty) && (
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    {chips}
                    {sortChip}
                    {clearAll}
                  </div>
                  {viewDirty && <div className="flex h-8 shrink-0 items-center gap-1">{saveButtons}</div>}
                </div>
              )}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-card">{rowsArea}</div>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="border-b border-border bg-surface px-3 py-2.5 sm:px-4">{head}</div>

          {readOnly && (
            <div className="flex items-center gap-3 border-b border-border bg-info-bg px-4 py-2 text-[13px] text-info">
              <Lock size={14} className="shrink-0" />
              <span className="flex-1"><strong>{table.table}</strong> belongs to {table.plugin} and is read-only here, so nothing bypasses its own validation.</span>
              {table.plugin === "authn" && <Button size="xs" variant="secondary" onClick={() => go("users")}>Open its screen</Button>}
            </div>
          )}

          {!table.applied ? (
            notMigrated
          ) : (
            <>
              {/* Views */}
              <div ref={sideWheel} className="scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-3 pt-1.5 sm:px-4">
                {tabs.map((v) => {
                  const on = v.id === activeTab;
                  const isDefault = (viewsQuery.data?.default_id ?? ALL_ROWS.id) === v.id;
                  return (
                    <button key={v.id} type="button" onClick={() => pickView(v.id)} className={cn("relative flex h-8 shrink-0 items-center gap-1.5 rounded-t-md px-2.5 text-[13px] font-medium max-sm:h-10", on ? "text-text" : "text-text-muted hover:text-text")}>
                      {v.name}
                      {isDefault && v.id !== ALL_ROWS.id && <Star size={10} className="fill-current text-text-faint" aria-label="Default view" />}
                      {on && viewDirty && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
                      {on && <span className="absolute inset-x-1.5 -bottom-px h-0.5 rounded-full bg-accent-action" />}
                    </button>
                  );
                })}
                {viewsFailed}
                {viewActions}
                {viewDirty && (
                  <span className="ml-1 flex shrink-0 items-center gap-1">
                    {saveButtons}
                  </span>
                )}
              </div>

              {/* Toolbar */}
              <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2 sm:px-4">
                {searchBox("min-w-0 flex-1 sm:w-60 sm:flex-none")}
                {phone && <AddFilter fields={filterFields} btnRef={filterBtn} open={filterOpen} setOpen={setFilterOpen} onAdd={(cd) => setQuery({ ...query, conditions: [...query.conditions, cd] })} compact />}
                {phone && (
                  <>
                    <button ref={setOptsBtn} type="button" aria-label="More table options" aria-expanded={optsOpen} onClick={() => setOptsOpen((v) => !v)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-surface text-text-muted shadow-card transition-colors active:bg-active">
                      <MoreHorizontal size={17} />
                    </button>
                    <Popover anchor={optsBtn} open={optsOpen} onClose={() => setOptsOpen(false)} title="Table options" sheetClassName="px-2 pb-4">
                      <MenuItem icon={<Columns3 size={15} />} hint={colState.hidden.length ? `${colState.hidden.length} hidden` : undefined} onSelect={() => { setOptsOpen(false); colsOpen[1](true); }}>Columns</MenuItem>
                      <MenuItem icon={<Rows3 size={15} />} hint={density === "comfortable" ? "On" : "Off"} onSelect={() => { setDensity(density === "comfortable" ? "compact" : "comfortable"); setOptsOpen(false); }}>Comfortable rows</MenuItem>
                      <MenuItem icon={<RefreshCw size={15} />} onSelect={() => { void rowsQuery.refetch(); setOptsOpen(false); }}>Refresh</MenuItem>
                    </Popover>
                    <ColumnsMenu all={allCols} state={colState} onChange={setColState} onReset={() => setColStates((m) => { const n = { ...m }; delete n[table.table]; return n; })} openState={colsOpen} />
                  </>
                )}
                <div ref={sideWheel} className={cn("flex min-w-0 items-center gap-1.5", phone ? "scrollbar-none w-full flex-nowrap overflow-x-auto" : "flex-1 flex-wrap", phone && !query.conditions.length && !sortLabel && !query.search && "hidden")}>
                  {chips}
                  {!phone && addFilter}
                  {sortChip}
                  {clearAll}
                </div>
                {!phone && (
                  <div className="ml-auto flex items-center gap-1.5">
                    {tools}
                  </div>
                )}
              </div>

              {rowsArea}
            </>
          )}
        </>
      )}

      {panelOpen && (
        <Sheet label={isNewRow ? `New ${table.stem}` : `${table.stem} row`} onClose={closePanel} width={620}>
          {isNewRow || panelRow ? (
            <RowPanel
              key={isNewRow ? `new-${newKey}` : panelRow!.id}
              table={table}
              tables={metas}
              row={isNewRow ? null : panelRow}
              isNew={isNewRow}
              seed={isNewRow ? seed : null}
              order={order}
              onClose={closePanel}
              onDiscard={closePanelNow}
              onDirty={(n) => { panelDirty.current = n; }}
              saveRef={panelSave}
              onNavigate={openRow}
              onSave={saveRow}
              onDuplicate={(values) => {
                // A copy starts without the row's identity and without values that must stay unique.
                const uniques = new Set(table.fields.filter((f) => f.unique).map((f) => f.name));
                const copy = Object.fromEntries(Object.entries(values).filter(([k]) => !["id", "created_at", "created_by", "updated_at", "updated_by"].includes(k) && !uniques.has(k)));
                setSeed(copy);
                setNewKey((n) => n + 1);
                openRow("new");
              }}
              onDelete={(id) => { setDeleteIds([id]); setDeleteFromBar(false); setDialog("delete"); }}
              onOpenFiltered={(t, field, id) => openTable(t, null, null, { field, value: id })}
              onOpenRef={openRef}
              onEditSchema={() => openSchema(`${table.plugin}/schemas/${table.stem}`)}
            />
          ) : rowQuery.isError ? (
            <div className="p-6"><Message icon={<SearchX size={20} />} title="Could not open this row" detail={loadError(rowQuery.error)} action={<Button onClick={closePanel}>Close</Button>} /></div>
          ) : (
            <div className="p-6 text-[13px] text-text-faint">Loading…</div>
          )}
        </Sheet>
      )}

      <Popover anchor={moreBtn.current} open={moreOpen} onClose={() => setMoreOpen(false)} placement="bottom-end" width={230} title="Table actions" className="p-1">
        {!readOnly && <MenuItem icon={<Upload size={14} />} onSelect={() => { setMoreOpen(false); setDialog("import"); }}>Import…</MenuItem>}
        <MenuItem icon={<Download size={14} />} onSelect={() => { setMoreOpen(false); setDialog("export"); }}>Export…</MenuItem>
        <MenuSep />
        <MenuItem icon={<FileCode2 size={14} />} onSelect={() => { setMoreOpen(false); openSchema(`${table.plugin}/schemas/${table.stem}`); }}>Schema</MenuItem>
      </Popover>

      <Popover anchor={viewMenuBtn.current} open={viewMenu} onClose={() => setViewMenu(false)} placement="bottom-start" width={230} title="View actions" className="p-1">
        <MenuItem icon={<Plus size={14} />} onSelect={() => { setViewMenu(false); setViewForm("new"); }}>New view…</MenuItem>
        {view?.editable && <MenuItem icon={<Pencil size={14} />} onSelect={() => { setViewMenu(false); setViewForm(view); }}>Edit view…</MenuItem>}
        {(activeTab !== ALL_ROWS.id || viewsQuery.data?.default_id) && <MenuSep />}
        {activeTab !== ALL_ROWS.id && (viewsQuery.data?.default_id === activeTab
          ? <MenuItem icon={<Star size={14} />} onSelect={() => void setDefaultView(null)}>Stop opening this view first</MenuItem>
          : <MenuItem icon={<Star size={14} />} onSelect={() => void setDefaultView(activeTab)}>Open this view first</MenuItem>)}
        {activeTab === ALL_ROWS.id && viewsQuery.data?.default_id && <MenuItem icon={<Star size={14} />} onSelect={() => void setDefaultView(null)}>Open All rows first</MenuItem>}
        {view?.editable && (
          <>
            <MenuSep />
            <MenuItem icon={<Trash2 size={14} />} danger onSelect={() => void deleteView()}>Delete view</MenuItem>
          </>
        )}
      </Popover>

      <Popover anchor={saveViewBtn.current} open={saveViewOpen} onClose={() => setSaveViewOpen(false)} width={290} title="Save view">
        <form className="flex flex-col gap-2 p-3" onSubmit={(e) => { e.preventDefault(); void saveView({ name: viewName.trim(), shared: viewShared, query }); }}>
          <label htmlFor="view-name" className="text-[13px] font-medium">Name this view</label>
          <input id="view-name" autoFocus value={viewName} onChange={(e) => setViewName(e.target.value)} placeholder="e.g. Pune engineering" maxLength={80} className="h-8 rounded-md border border-border-strong bg-surface px-2.5 text-base outline-none focus:border-accent-500 sm:text-[13px]" />
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={viewShared} onChange={(e) => setViewShared(e.target.checked)} className="accent-[var(--accent-action)]" />
            Share with every administrator
          </label>
          <p className="text-[12px] text-text-faint">Saves filters, search and sort. {viewShared ? "Only you can change it." : "Only you see it."}</p>
          <Button type="submit" variant="primary" size="xs" className="self-end" disabled={busy || !viewName.trim()}>Save view</Button>
        </form>
      </Popover>

      {viewForm && (
        <ViewDialog
          table={table.table}
          fields={filterFields}
          // A new view starts from what All rows shows now (filters already set in the toolbar), and empty from any other view.
          initial={viewForm === "new"
            ? { name: "", shared: false, query: activeTab === ALL_ROWS.id ? query : EMPTY_QUERY, editing: false }
            : { name: viewForm.name, shared: viewForm.scope === "shared", query, editing: true }}
          busy={busy}
          onClose={() => setViewForm(null)}
          onSave={(v) => void saveView({ ...v, existing: viewForm === "new" ? undefined : viewForm })}
        />
      )}
      {dialog === "export" && <ExportDialog table={table.table} matching={total} matchingCapped={totalCapped} selected={selected.size} visibleCols={columns.length} allCols={allCols.length} busy={busy} onClose={() => setDialog(null)} onStart={(o) => void startExport(o)} />}
      {dialog === "import" && <ImportDialog table={table} fields={table.fields} onClose={() => setDialog(null)} onStarted={() => { setDialog(null); toast.info("Import queued", "Review and commit it under Import / Export.", { label: "View job", run: () => go("data-jobs") }); }} />}
      {dialog === "bulk" && <BulkEditDialog fields={table.fields} count={selected.size} matching={matchingAll} onClose={() => setDialog(null)} onApply={(f, v, every) => void bulkEdit(f, v, every)} />}
      {leaving !== null && <UnsavedDialog isNew={isNewRow} stem={table.stem} count={leaving} saving={leaveSaving} onKeep={() => setLeaving(null)} onDiscard={closePanelNow} onSave={() => void saveAndLeave()} />}
      {dialog === "delete" && <DeleteDialog count={deleteIds.length} matching={deleteFromBar ? matchingAll : null} table={table.table} onClose={() => setDialog(null)} onConfirm={(every) => void doDelete(deleteIds, every)} />}
    </>
  );
}
