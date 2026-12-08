import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArchiveRestore, CircleAlert, ListFilter, Loader2, Trash2 } from "lucide-react";
import { trash as trashApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { TrashRow } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { useDebounced } from "../../lib/hooks";
import { loadRefLabels } from "../../data/refs";
import { useTable } from "../../data/tables";
import { useWorkspace } from "../../data/workspace";
import { CellView } from "../data/cells";
import { usePageCrumb } from "../../shell/crumbs";
import { Button } from "../../ui/Button";
import { Field, Input, SearchInput, Select } from "../../ui/Inputs";
import { Badge } from "../../ui/Badge";
import { Popover } from "../../ui/Popover";
import { Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { BulkBar, DataTable, EmptyState, Mono, PageFrame, SheetFrame, Toolbar, rel, type Col } from "../kit";

const DAY = 86400000;

/** Whole days before the row is purged, or null when nothing is ever purged. */
const daysLeft = (iso: string, retention: number) => (retention > 0 ? Math.max(0, Math.ceil((new Date(iso).getTime() + retention * DAY - Date.now()) / DAY)) : null);

interface RestoreResult {
  restored: { id: string; table: string; trashId: string }[];
  /** trash id -> why the server refused it */
  failed: Map<string, string>;
}

/** The filter popover's choices. Dates are the user's own calendar days (yyyy-mm-dd), both ends included. */
interface TrashFilter {
  table: string;
  from: string;
  to: string;
}
const NO_FILTER: TrashFilter = { table: "", from: "", to: "" };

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
  const [selected, setSelected] = useState<Set<string>>(new Set());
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
  const activeFilters = (filter.table ? 1 : 0) + (filter.from || filter.to ? 1 : 0);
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
    { key: "drop_type", header: "drop_type", cell: (t) => <Badge>{t.drop_type}</Badge> },
    { key: "deleted_by", header: "deleted_by", hide: "md", cell: (t) => <span className="text-text-muted">{t.deleted_by ?? "unknown"}</span> },
    { key: "deleted_at", header: "deleted_at", cell: (t) => <span className="tnum text-text-muted" title={purgeNote(t)}>{formatDateTime(t.deleted_at)}</span> },
  ];

  const emptyState = (
    <EmptyState icon={<Trash2 size={20} />} title={filtered ? "Nothing matches" : "Trash is empty"} action={filtered ? <Button onClick={clearAll}>Clear search and filters</Button> : undefined}>
      {filtered ? "Try another search, table or date range." : retention > 0 ? `Deleted rows land here and can be restored for ${plural(retention, "day")}.` : "Deleted rows land here and can be restored."}
    </EmptyState>
  );

  return (
    <PageFrame
      title="Trash"
      description={retention > 0 ? <>Rows deleted from any table stay here for {plural(retention, "day")}, then they are removed for good.</> : "Rows deleted from any table stay here until they are removed."}
    >
      <Toolbar right={total === null ? undefined : plural(total, "row")}>
        <SearchInput value={q} onChange={setQ} placeholder="Search table, ID, deleted by or date…" className="w-full sm:w-72" />
        <Button ref={setFilterBtn} icon={<ListFilter size={14} />} onClick={() => setFilterOpen((v) => !v)} aria-expanded={filterOpen} className={cn(activeFilters > 0 && "border-accent-500")}>
          Filter
          {activeFilters > 0 && <span className="rounded bg-accent-action px-1.5 text-[11.5px] font-semibold text-white tnum">{activeFilters}</span>}
        </Button>
        {activeFilters > 0 && <Button variant="ghost" size="sm" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button>}
      </Toolbar>
      <Popover anchor={filterBtn} open={filterOpen} onClose={() => setFilterOpen(false)} width={320} title="Filter trash" className="p-4">
        <div className="flex flex-col gap-4">
          <Field label="Table" htmlFor="trash-table">
            <Select id="trash-table" value={filter.table} onChange={(e) => setFilter({ table: e.target.value })}>
              <option value="">Any table</option>
              {filter.table && !(tables.data ?? []).includes(filter.table) && <option value={filter.table}>{filter.table}</option>}
              {(tables.data ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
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
            empty={emptyState}
            card={(t) => (
              <span className="flex flex-col gap-1">
                <span className="flex items-center justify-between gap-2"><Mono className="truncate text-[12.5px]">{t.table}</Mono><Badge>{t.drop_type}</Badge></span>
                <Mono className="truncate text-[12px] text-text-faint">{t.id}</Mono>
                <span className="text-[12.5px] text-text-faint">{t.deleted_by ?? "unknown"} · {formatDateTime(t.deleted_at)}</span>
              </span>
            )}
          />
          {list.hasNextPage && <div className="flex justify-center"><Button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</Button></div>}
        </>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="ghost" icon={<ArchiveRestore size={13} />} disabled={busy} onClick={() => void restoreFromList([...selected])}>Restore</Button>
      </BulkBar>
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
  const info = useTable(row?.table ?? null);
  const fields = useMemo(() => (info.table?.fields ?? []).filter((f) => f.type !== "TABLE"), [info.table]);

  useEffect(() => {
    if (row && fields.length) void loadRefLabels(fields, [row.snapshot]);
  }, [row, fields]);

  if (entry.isPending) return <p className="flex items-center gap-2 p-6 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Opening the deleted row…</p>;
  if (entry.isError || !row) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-[14px] font-medium">This row could not be opened.</p>
        <p className="text-[13px] text-text-muted">{loadError(entry.error)}</p>
        <span className="flex gap-2"><Button onClick={() => void entry.refetch()}>Try again</Button><Button variant="ghost" onClick={onClose}>Close</Button></span>
      </div>
    );
  }

  const days = daysLeft(row.deleted_at, retention);
  const title = listed?.label ?? `${String(row.snapshot.id ?? row.id).slice(0, 8)}…`;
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
      subtitle={<><span className="font-mono">{row.table}</span> · deleted by {row.deleted_by ?? "unknown"} {rel(row.deleted_at)}{days !== null && <> · {days === 0 ? "removed today" : `${plural(days, "day")} left`}</>}</>}
      onClose={onClose}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "fields", label: "Fields" }, { value: "json", label: "JSON" }]} />}
      footer={<><span className="flex-1" /><Button variant="primary" icon={<ArchiveRestore size={14} />} disabled={busy} onClick={() => void doRestore()}>{busy ? "Restoring…" : "Restore"}</Button></>}
    >
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {problem && (
          <div role="alert" className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="flex-1">Not restored: {problem}</span>
          </div>
        )}
        {!info.listed && !info.listLoading && <p className="rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">The {row.table} table no longer exists, so this row cannot be restored. Its values are kept below.</p>}
        {tab === "fields" && fields.length > 0 ? (
          <dl className="grid grid-cols-[minmax(110px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]">
            {fields.map((f) => (
              <div key={f.name} className="contents">
                <dt className="truncate font-mono text-[12.5px] text-text-faint">{f.name}</dt>
                <dd className="min-w-0"><CellView field={f} row={row.snapshot as never} /></dd>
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
