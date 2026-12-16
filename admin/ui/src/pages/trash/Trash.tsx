import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArchiveRestore, CircleAlert, Eraser, ListFilter, Loader2, Trash2 } from "lucide-react";
import { trash as trashApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { DropType, TrashRow, TrashRowDetail } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { useDebounced, usePhone } from "../../lib/hooks";
import { loadRefLabels } from "../../data/refs";
import { useTable } from "../../data/tables";
import { useWorkspace } from "../../data/workspace";
import { CellView } from "../data/cells";
import { usePageCrumb } from "../../shell/crumbs";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, SearchInput, Select } from "../../ui/Inputs";
import { Badge, type Tone } from "../../ui/Badge";
import { Popover } from "../../ui/Popover";
import { Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock, CopyButton } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { BulkRunDialog, useBulkRun } from "../access/BulkRun";
import { BulkBar, BulkConfirm, DataTable, EmptyState, FilterButton, Mono, PageFrame, SheetFrame, Toolbar, rel, type Col, InfiniteFooter } from "../kit";

const DAY = 86400000;

/** Whole days before the row is purged, or null when nothing is ever purged. */
const daysLeft = (iso: string, retention: number) => (retention > 0 ? Math.max(0, Math.ceil((new Date(iso).getTime() + retention * DAY - Date.now()) / DAY)) : null);

interface RestoreResult {
  restored: { id: string; table: string; trashId: string }[];
  /** trash id -> why the server refused it */
  failed: Map<string, string>;
}

const DROP_TONE: Record<DropType, Tone> = { Row: "neutral", Column: "info", Table: "warning" };
const DROP_HINT: Record<DropType, string> = {
  Row: "A deleted row; restore it here",
  Column: "Values of a column a schema change dropped (up to 10,000 per entry)",
  Table: "One row of a table a schema change dropped",
};
/** The CLI that puts a dropped column's values or a dropped table's row back. */
const recoverCommand = (id: string) => `arc pgdb trash recover ${id}`;
/** A row delete records who did it; a schema change does not. */
const deletedBy = (t: Pick<TrashRow, "drop_type" | "deleted_by">) => t.deleted_by ?? (t.drop_type === "Row" ? "unknown" : "schema change");

/** The filter popover's choices. Dates are the user's own calendar days (yyyy-mm-dd), both ends included. */
interface TrashFilter {
  table: string;
  dropType: "" | DropType;
  from: string;
  to: string;
}
const NO_FILTER: TrashFilter = { table: "", dropType: "", from: "", to: "" };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Start of a local day as an instant; `next` gives the start of the day after (the exclusive upper bound). */
const dayStart = (day: string, next = false) => {
  const d = new Date(`${day}T00:00:00`);
  if (next) d.setDate(d.getDate() + 1);
  return d.toISOString();
};
const PRESETS: { label: string; days: number }[] = [
  { label: "Today", days: 0 },
  { label: "Last 7 days", days: 6 },
  { label: "Last 30 days", days: 29 },
];

export function TrashPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const qc = useQueryClient();
  const { openTable } = useWorkspace();
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [filter, setFilterState] = useState<TrashFilter>(NO_FILTER);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterBtn, setFilterBtn] = useState<HTMLButtonElement | null>(null);
  const phone = usePhone();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [askRestore, setAskRestore] = useState(false);
  const bulk = useBulkRun();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setFilter = (patch: Partial<TrashFilter>) => {
    setFilterState((f) => ({ ...f, ...patch }));
    setSelected(new Set());
  };
  const badRange = !!filter.from && !!filter.to && filter.from > filter.to;
  const tables = useQuery({ queryKey: keys.trashTables, queryFn: trashApi.tables, staleTime: 10_000, enabled: filterOpen || !!filter.table });
  const request = {
    table: filter.table || undefined,
    dropType: filter.dropType || undefined,
    q: search.trim(),
    deletedAfter: filter.from && !badRange ? dayStart(filter.from) : undefined,
    deletedBefore: filter.to && !badRange ? dayStart(filter.to, true) : undefined,
  };
  const list = useInfiniteQuery({
    queryKey: keys.trashList(request),
    queryFn: ({ pageParam }) => trashApi.list({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const retention = list.data?.pages[0]?.retention_days ?? 0;
  const activeFilters = (filter.table ? 1 : 0) + (filter.dropType ? 1 : 0) + (filter.from || filter.to ? 1 : 0);
  const filtered = activeFilters > 0 || request.q !== "";
  const clearAll = () => {
    setQ("");
    setFilter(NO_FILTER);
  };

  /** Restores one by one. A row whose parent comes back in the same batch is refused the first time round,
   *  so what failed is tried again while anything is still getting through. */
  const restore = async (ids: string[]): Promise<RestoreResult> => {
    const result: RestoreResult = { restored: [], failed: new Map() };
    let pending = ids;
    for (let pass = 0; pass < 3 && pending.length; pass++) {
      const next: string[] = [];
      for (const id of pending) {
        try {
          const done = await trashApi.restore(id);
          result.restored.push({ ...done, trashId: id });
          result.failed.delete(id);
        } catch (e) {
          result.failed.set(id, actionError(e));
          next.push(id);
        }
      }
      if (next.length === pending.length) break;
      pending = next;
    }
    void qc.invalidateQueries({ queryKey: ["trash"] });
    void qc.invalidateQueries({ queryKey: keys.trashTables });
    for (const t of new Set(result.restored.map((r) => r.table))) void qc.invalidateQueries({ queryKey: keys.rows(t) });
    return result;
  };
  /** Restores every deleted row the filter matches, a chunk at a time, with progress. */
  const restoreAll = () => {
    void bulk.start({
      title: `Restore ${plural(total ?? 0, "row")}`,
      total: total ?? 0,
      step: (after) => trashApi.restoreByFilter({ table: request.table, q: request.q, deletedAfter: request.deletedAfter, deletedBefore: request.deletedBefore, after }),
      onFinish: (s) => {
        void qc.invalidateQueries({ queryKey: ["trash"] });
        void qc.invalidateQueries({ queryKey: keys.trashTables });
        void qc.invalidateQueries({ queryKey: ["rows"] }); // rows came back into any table
        setSelected(new Set());
        if (s.phase === "failed") toast.error("Restoring stopped", s.error);
      },
    });
  };
  // "All matching" is offered only while the list shows deleted rows alone, so its count is what would be restored.
  const matching = filter.dropType === "Row" ? total : null;
  const restoreFromList = async (ids: string[]) => {
    setBusy(true);
    try {
      const r = await restore(ids);
      setSelected(new Set());
      const first = r.restored[0];
      const why = [...r.failed.values()][0];
      if (r.restored.length === 1 && !r.failed.size) toast.success("Row restored", `Back in ${first.table}.`, { label: "Open row", run: () => openTable(first.table, first.id) });
      else if (r.restored.length) toast.success(`${plural(r.restored.length, "row")} restored`, r.failed.size ? `${r.failed.size} could not be restored: ${why}` : undefined);
      else toast.error("Nothing restored", why);
    } finally {
      setBusy(false);
    }
  };

  const purgeNote = (t: TrashRow) => (retention > 0 ? `Removed for good ${formatDateTime(new Date(new Date(t.deleted_at).getTime() + retention * DAY).toISOString())}` : undefined);
  const cols: Col<TrashRow>[] = [
    { key: "id", header: "id", cell: (t) => <span title={t.id}><Mono className="text-[12.5px]">{t.id}</Mono></span> },
    { key: "table", header: "table", cell: (t) => <Mono className="text-[12.5px]">{t.table}</Mono> },
    { key: "drop_type", header: "drop_type", cell: (t) => <Badge tone={DROP_TONE[t.drop_type] ?? "neutral"} title={DROP_HINT[t.drop_type]}>{t.drop_type}</Badge> },
    { key: "deleted_by", header: "deleted_by", hide: "md", cell: (t) => <span className={cn("text-text-muted", !t.deleted_by && "italic text-text-faint")}>{deletedBy(t)}</span> },
    { key: "deleted_at", header: "deleted_at", cell: (t) => <span className="tnum text-text-muted" title={purgeNote(t)}>{formatDateTime(t.deleted_at)}</span> },
  ];

  const emptyState = (
    <EmptyState icon={<Trash2 size={20} />} title={filtered ? "Nothing matches" : "Trash is empty"} action={filtered ? <Button onClick={clearAll}>Clear search and filters</Button> : undefined}>
      {filtered ? "Try another search, table, drop type or date range." : retention > 0 ? `Deleted rows, and what a schema change drops, land here for ${plural(retention, "day")}.` : "Deleted rows, and what a schema change drops, land here."}
    </EmptyState>
  );

  return (
    <PageFrame
      title="Trash"
      description={retention > 0 ? <>Deleted rows, and the values of dropped columns and tables, stay here for {plural(retention, "day")}, then they are removed for good.</> : "Deleted rows, and the values of dropped columns and tables, stay here until they are removed."}
    >
      <Toolbar right={total === null ? undefined : plural(total, "row")} search={<SearchInput value={q} onChange={setQ} placeholder="Search table, ID, deleted by or date…" className="w-44 sm:w-72" />}>
        {phone ? <FilterButton btnRef={setFilterBtn} active={activeFilters} open={filterOpen} onClick={() => setFilterOpen((v) => !v)} /> : (
          <Button ref={setFilterBtn} icon={<ListFilter size={14} />} onClick={() => setFilterOpen((v) => !v)} aria-expanded={filterOpen} className={cn(activeFilters > 0 && "border-accent-500")}>
          Filter
          {activeFilters > 0 && <span className="rounded bg-accent-action px-1.5 text-[11.5px] font-semibold text-white tnum">{activeFilters}</span>}
        </Button>
        )}
        {activeFilters > 0 && (phone ? <IconButton label="Clear filters" icon={<Eraser size={17} />} onClick={() => setFilter(NO_FILTER)} className="border border-border-strong bg-surface shadow-card" /> : <Button variant="ghost" size="sm" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>)}
      </Toolbar>
      <Popover anchor={filterBtn} open={filterOpen} onClose={() => setFilterOpen(false)} width={320} title="Filter trash" className="p-4" sheetClassName="px-4 pb-5 pt-1">
        <div className="flex flex-col gap-4">
          <Field label="Table" htmlFor="trash-table">
            <Select id="trash-table" value={filter.table} onChange={(e) => setFilter({ table: e.target.value })}>
              <option value="">Any table</option>
              {filter.table && !(tables.data ?? []).includes(filter.table) && <option value={filter.table}>{filter.table}</option>}
              {(tables.data ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Drop type" htmlFor="trash-drop-type">
            <Select id="trash-drop-type" value={filter.dropType} onChange={(e) => setFilter({ dropType: e.target.value as TrashFilter["dropType"] })}>
              <option value="">Any drop type</option>
              <option value="Row">Row: deleted rows</option>
              <option value="Column">Column: dropped columns</option>
              <option value="Table">Table: dropped tables</option>
            </Select>
          </Field>
          <Field label="Deleted between" error={badRange ? "The start date is after the end date." : null}>
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" aria-label="From" value={filter.from} max={filter.to || undefined} onChange={(e) => setFilter({ from: e.target.value })} invalid={badRange} className="tnum" />
              <Input type="date" aria-label="To" value={filter.to} min={filter.from || undefined} onChange={(e) => setFilter({ to: e.target.value })} invalid={badRange} className="tnum" />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PRESETS.map((p) => {
                const from = new Date();
                from.setDate(from.getDate() - p.days);
                return <Button key={p.label} size="xs" variant="secondary" onClick={() => setFilter({ from: ymd(from), to: ymd(new Date()) })}>{p.label}</Button>;
              })}
            </div>
          </Field>
          <div className="flex items-center justify-between border-t border-border pt-3">
            <Button variant="ghost" size="sm" disabled={!activeFilters} onClick={() => setFilter(NO_FILTER)}>Clear</Button>
            <Button size="sm" variant="primary" onClick={() => setFilterOpen(false)}>Done</Button>
          </div>
        </div>
      </Popover>

      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the trash" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the trash…</p>
      ) : (
        <>
          <DataTable
            label="Deleted rows"
            rows={rows}
            cols={cols}
            rowKey={(t) => t.id}
            onOpen={(t) => setOpen(t.id)}
            active={open}
            selected={selected}
            onSelected={setSelected}
            selectable={(t) => t.drop_type === "Row"}
            whyNot={(t) => `A dropped ${t.drop_type.toLowerCase()} cannot be restored from this list: only deleted rows can. Recover it on the command line with: arc pgdb trash recover ${t.id}`}
            empty={emptyState}
            card={(t) => (
              <span className="flex flex-col gap-1">
                <span className="flex items-center justify-between gap-2"><Mono className="truncate text-[12.5px]">{t.table}</Mono><Badge tone={DROP_TONE[t.drop_type] ?? "neutral"}>{t.drop_type}</Badge></span>
                <Mono className="truncate text-[12px] text-text-faint">{t.id}</Mono>
                <span className="text-[12.5px] text-text-faint">{deletedBy(t)} · {formatDateTime(t.deleted_at)}</span>
              </span>
            )}
          />
          <InfiniteFooter query={list} count={rows.length} total={total} />
        </>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="ghost" icon={<ArchiveRestore size={13} />} disabled={busy} onClick={() => setAskRestore(true)}>Restore</Button>
      </BulkBar>
      {askRestore && (
        <BulkConfirm verb="Restore" noun="row" count={selected.size} matching={matching} icon={<ArchiveRestore size={16} />} busy={busy} onConfirm={(every) => { setAskRestore(false); if (every) restoreAll(); else void restoreFromList([...selected]); }} onClose={() => setAskRestore(false)}>
          <p>They go back to the tables they were deleted from. A row that cannot come back (its parent is gone, or another row holds its unique value) is passed over and the rest are restored.</p>
        </BulkConfirm>
      )}
      {bulk.state && <BulkRunDialog state={bulk.state} unit="deleted rows" skipWords={{ failed: "could not be restored" }} onStop={bulk.stop} onClose={bulk.close} />}
      {open && (
        <Sheet label="Deleted row" onClose={() => setOpen(null)} width={540}>
          <TrashSheet key={open} id={open} retention={retention} listed={rows.find((r) => r.id === open)} onClose={() => setOpen(null)} restore={restore} />
        </Sheet>
      )}
    </PageFrame>
  );
}

function TrashSheet({ id, retention, listed, onClose, restore }: { id: string; retention: number; listed?: TrashRow; onClose: () => void; restore: (ids: string[]) => Promise<RestoreResult> }) {
  const { openTable } = useWorkspace();
  const toast = useToast();
  const [tab, setTab] = useState<"fields" | "json">("fields");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const entry = useQuery({ queryKey: keys.trashRow(id), queryFn: () => trashApi.get(id) });
  const row = entry.data;
  const isColumn = row?.drop_type === "Column";
  const doc = row && !isColumn && !Array.isArray(row.snapshot) ? row.snapshot : null;
  const info = useTable(row?.table ?? null);
  const fields = useMemo(() => (info.table?.fields ?? []).filter((f) => f.type !== "TABLE"), [info.table]);

  useEffect(() => {
    if (doc && fields.length) void loadRefLabels(fields, [doc]);
  }, [doc, fields]);

  if (entry.isPending) return <p className="flex items-center gap-2 p-6 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Opening the trash entry…</p>;
  if (entry.isError || !row) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-[14px] font-medium">This entry could not be opened.</p>
        <p className="text-[13px] text-text-muted">{loadError(entry.error)}</p>
        <span className="flex gap-2"><Button onClick={() => void entry.refetch()}>Try again</Button><Button variant="ghost" onClick={onClose}>Close</Button></span>
      </div>
    );
  }

  const days = daysLeft(row.deleted_at, retention);
  const restorable = row.drop_type === "Row";
  const title = isColumn
    ? <>Dropped column <span className="font-mono">{row.column ?? "?"}</span></>
    : (listed?.label ?? `${String(doc?.id ?? row.id).slice(0, 8)}…`);
  const doRestore = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await restore([id]);
      const done = r.restored[0];
      if (done) {
        toast.success("Row restored", `Back in ${done.table}.`, { label: "Open row", run: () => openTable(done.table, done.id) });
        onClose();
      } else {
        setProblem(r.failed.get(id) ?? "It could not be restored.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetFrame
      title={title}
      subtitle={<><span className="font-mono">{row.table}</span> · <Badge tone={DROP_TONE[row.drop_type] ?? "neutral"}>{row.drop_type}</Badge> · {row.deleted_by || restorable ? <>deleted by {deletedBy(row)}</> : "dropped by a schema change"} {rel(row.deleted_at)}{days !== null && <> · {days === 0 ? "removed today" : `${plural(days, "day")} left`}</>}</>}
      onClose={onClose}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "fields", label: isColumn ? "Values" : "Fields" }, { value: "json", label: "JSON" }]} />}
      footer={restorable ? <><span className="flex-1" /><Button variant="primary" icon={<ArchiveRestore size={14} />} disabled={busy} onClick={() => void doRestore()}>{busy ? "Restoring…" : "Restore"}</Button></> : <RecoverHint id={row.id} />}
    >
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {problem && (
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="flex-1">Not restored: {problem}</span>
          </div>
        )}
        {restorable && !info.listed && !info.listLoading && <p className="rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">The {row.table} table no longer exists, so this row cannot be restored. Its values are kept below.</p>}
        {!restorable && <p className="rounded-lg bg-info-bg px-3 py-2 text-[12.5px] text-info">{DROP_HINT[row.drop_type]}. It is kept read-only here; the command below puts it back.</p>}
        {isColumn && tab === "fields" ? (
          <ColumnValues row={row} />
        ) : tab === "fields" && doc && fields.length > 0 ? (
          <dl className="grid grid-cols-[minmax(110px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]">
            {fields.map((f) => (
              <div key={f.name} className="contents">
                <dt className="truncate font-mono text-[12.5px] text-text-faint">{f.name}</dt>
                <dd className="min-w-0"><CellView field={f} row={doc as never} /></dd>
              </div>
            ))}
          </dl>
        ) : tab === "fields" && info.loading ? (
          <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={13} className="animate-spin" /> Loading the fields…</p>
        ) : <CodeBlock code={JSON.stringify(row.snapshot, null, 2)} />}
      </div>
    </SheetFrame>
  );
}

/** A Column entry: which rows had which value. The server sends the first 100 of up to 10,000. */
function ColumnValues({ row }: { row: TrashRowDetail }) {
  const values = Array.isArray(row.snapshot) ? row.snapshot : [];
  const col = row.column ?? "";
  const count = row.value_count ?? values.length;
  if (!values.length) return <p className="text-[13px] text-text-faint">This entry holds no values.</p>;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12.5px] text-text-muted">{count > values.length ? `The first ${values.length} of ${count.toLocaleString()} values; the JSON tab shows the same ${values.length}.` : plural(count, "value")}</p>
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="border-b border-border bg-sunken text-left text-text-faint">
              <th scope="col" className="px-3 py-1.5 font-medium">row id</th>
              <th scope="col" className="px-3 py-1.5 font-mono font-medium">{col}</th>
            </tr>
          </thead>
          <tbody>
            {values.map((v, i) => (
              <tr key={i} className="border-b border-border last:border-0">
                <td className="max-w-0 truncate px-3 py-1.5 font-mono text-text-faint">{String(v._row_id ?? "")}</td>
                <td className="max-w-0 truncate px-3 py-1.5">{v[col] === null || v[col] === undefined ? <span className="text-text-faint">null</span> : typeof v[col] === "object" ? <span className="font-mono">{JSON.stringify(v[col])}</span> : String(v[col])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** In place of Restore for a dropped column or table: the CLI command that recovers it. */
function RecoverHint({ id }: { id: string }) {
  const cmd = recoverCommand(id);
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <span className="shrink-0 text-[12.5px] text-text-faint">Recover with</span>
      <code className="min-w-0 flex-1 truncate rounded bg-sunken px-2 py-1 font-mono text-[12px]" title={cmd}>{cmd}</code>
      <CopyButton text={cmd} label="Copy" />
    </div>
  );
}
