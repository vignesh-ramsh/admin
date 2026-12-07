import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArchiveRestore, CircleAlert, Clock, Loader2, Table2, Trash2 } from "lucide-react";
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
import { Checkbox, SearchInput } from "../../ui/Inputs";
import { Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { BulkBar, EmptyState, FilterPills, PageFrame, SheetFrame, Toolbar, rel } from "../kit";

const DAY = 86400000;

function bucket(iso: string) {
  const days = (Date.now() - new Date(iso).getTime()) / DAY;
  return days < 1 && new Date(iso).getDate() === new Date().getDate() ? "Today" : days < 2 ? "Yesterday" : days < 7 ? "Earlier this week" : days < 30 ? "Last few weeks" : "Older";
}

/** Whole days before the row is purged, or null when nothing is ever purged. */
const daysLeft = (iso: string, retention: number) => (retention > 0 ? Math.max(0, Math.ceil((new Date(iso).getTime() + retention * DAY - Date.now()) / DAY)) : null);
const titleOf = (t: Pick<TrashRow, "id" | "label">) => t.label ?? `${t.id.slice(0, 8)}…`;

interface RestoreResult {
  restored: { id: string; table: string; trashId: string }[];
  /** trash id -> why the server refused it */
  failed: Map<string, string>;
}

export function TrashPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const qc = useQueryClient();
  const { openTable } = useWorkspace();
  const [table, setTable] = useState("all");
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const counts = useQuery({ queryKey: keys.trashCounts, queryFn: trashApi.counts, staleTime: 10_000 });
  const request = { table: table === "all" ? undefined : table, q: search.trim() };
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
  const tableCounts = useMemo(() => Object.entries(counts.data?.counts ?? {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [counts.data]);
  const everything = tableCounts.reduce((n, [, c]) => n + c, 0);
  const filtered = table !== "all" || request.q !== "";
  const groups = useMemo(() => {
    const m = new Map<string, TrashRow[]>();
    for (const t of rows) {
      const b = bucket(t.deleted_at);
      if (!m.has(b)) m.set(b, []);
      m.get(b)!.push(t);
    }
    return [...m.entries()];
  }, [rows]);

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
    void qc.invalidateQueries({ queryKey: keys.trashCounts });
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

  return (
    <PageFrame
      title="Trash"
      description={retention > 0 ? <>Rows deleted from any table stay here for {plural(retention, "day")}, then they are removed for good.</> : "Rows deleted from any table stay here until they are removed."}
      width="max-w-5xl"
    >
      <Toolbar right={total === null ? undefined : plural(total, "row")}>
        <SearchInput value={q} onChange={setQ} placeholder="Search table, ID, deleted by or date…" className="w-full sm:w-64" />
        <FilterPills label="Table" value={table} onChange={(t) => { setTable(t); setSelected(new Set()); }} items={[{ value: "all", label: "All tables", count: counts.isSuccess ? everything : undefined }, ...tableCounts.map(([t, n]) => ({ value: t, label: <span className="font-mono text-[12.5px]">{t}</span>, count: n }))]} />
      </Toolbar>

      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the trash" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the trash…</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Trash2 size={20} />} title={filtered ? "Nothing matches" : "Trash is empty"}>{filtered ? "Try another table or search." : retention > 0 ? `Deleted rows land here and can be restored for ${plural(retention, "day")}.` : "Deleted rows land here and can be restored."}</EmptyState>
      ) : (
        <>
          {groups.map(([g, items]) => {
            const all = items.every((t) => selected.has(t.id));
            return (
              <section key={g} className="flex flex-col gap-2">
                <div className="flex items-center gap-2.5 px-1">
                  <Checkbox checked={all} indeterminate={!all && items.some((t) => selected.has(t.id))} onChange={() => setSelected((s) => { const n = new Set(s); items.forEach((t) => (all ? n.delete(t.id) : n.add(t.id))); return n; })} label={`Select ${g}`} />
                  <h2 className="text-[13px] font-semibold">{g}</h2>
                  <span className="text-[12.5px] text-text-faint">{items.length}</span>
                </div>
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-card">
                  {items.map((t) => {
                    const days = daysLeft(t.deleted_at, retention);
                    return (
                      <li key={t.id} className={cn("flex items-center gap-3 px-3.5 py-2.5", selected.has(t.id) && "bg-selected/60")}>
                        <Checkbox checked={selected.has(t.id)} onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })} label={`Select ${titleOf(t)}`} />
                        <button type="button" onClick={() => setOpen(t.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-faint"><Table2 size={15} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2"><span className="truncate text-[13.5px] font-medium">{titleOf(t)}</span><span className="shrink-0 font-mono text-[12px] text-text-faint">{t.table}</span></span>
                            <span className="block truncate text-[12.5px] text-text-faint">deleted by {t.deleted_by ?? "unknown"} {rel(t.deleted_at)}</span>
                          </span>
                          {days !== null && <span className={cn("hidden shrink-0 items-center gap-1 text-[12px] sm:flex", days <= 3 ? "font-medium text-danger" : "text-text-faint")} title={`Removed ${formatDateTime(new Date(new Date(t.deleted_at).getTime() + retention * DAY).toISOString())}`}><Clock size={12} />{days === 0 ? "today" : `${days}d left`}</span>}
                        </button>
                        <Button size="xs" variant="secondary" icon={<ArchiveRestore size={13} />} disabled={busy} onClick={() => void restoreFromList([t.id])}><span className="max-sm:hidden">Restore</span></Button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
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
