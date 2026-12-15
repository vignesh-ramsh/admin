import { useMemo, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, CheckCheck, CircleAlert, Copy, Download, Eraser, FileSpreadsheet, FileUp, Loader2, RotateCcw, Table2 } from "lucide-react";
import { dataJobs } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { DataJobRow, ImportRowError } from "@/api/types";
import { uploadFile } from "@/api/upload";
import { cn } from "../../lib/cn";
import { formatDateTime, formatNumber, plural } from "../../lib/format";
import { copyText, useDebounced } from "../../lib/hooks";
import { ATTENTION_STATUSES, LIVE_STATUSES, OPEN_STATUSES, POLL_MS, exportSettings, figures, importSettings, isLive, needsReview, progressOf, useJobCounts, type JobStatus } from "../../data/dataJobs";
import { useTableList } from "../../data/tables";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge, type Tone } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Field, SearchInput, Select } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Meter, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col, PurgeButton } from "../kit";

const TONE: Record<JobStatus, Tone> = { Queued: "neutral", PendingReview: "warning", Running: "accent", Completed: "success", CompletedWithErrors: "warning", Failed: "danger" };
const LABEL: Record<JobStatus, string> = { Queued: "Queued", PendingReview: "Needs review", Running: "Running", Completed: "Completed", CompletedWithErrors: "Completed with errors", Failed: "Failed" };
type Filter = "all" | "live" | "attention" | "done";
const FILTER_STATUS: Record<Filter, string | undefined> = { all: undefined, live: LIVE_STATUSES, attention: ATTENTION_STATUSES, done: "Completed" };
const PRUNE_DAYS = 30;

const duration = (j: Pick<DataJobRow, "started_at" | "finished_at">) => {
  if (!j.started_at) return "—";
  const ms = new Date(j.finished_at ?? new Date().toISOString()).getTime() - new Date(j.started_at).getTime();
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

/** Everything a list or a sheet changes about jobs goes stale together. */
function useRefreshJobs() {
  const qc = useQueryClient();
  return (id?: string) => {
    void qc.invalidateQueries({ queryKey: ["data-jobs"] });
    void qc.invalidateQueries({ queryKey: keys.dataJobCounts });
    if (id) void qc.invalidateQueries({ queryKey: keys.dataJob(id) });
  };
}

export function DataJobsPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const refresh = useRefreshJobs();
  const [params, setParams] = useSearchParams();
  const open = params.get("job");
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("job", id); else n.delete("job"); return n; }, { replace: true });
  const [filter, setFilter] = useState<Filter>("all");
  const [dir, setDir] = useState<"all" | "Import" | "Export">("all");
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const [dialog, setDialog] = useState<null | "Import" | "Export" | "prune">(null);

  const counts = useJobCounts().data?.counts;
  const inFlight = !!counts && counts.Queued + counts.Running > 0;
  const countOf = (f: Filter) => !counts ? undefined : f === "all" ? Object.values(counts).reduce((a, b) => a + b, 0) : f === "live" ? counts.Queued + counts.Running : f === "attention" ? counts.PendingReview + counts.Failed + counts.CompletedWithErrors : counts.Completed;

  // Work that is moving or waiting for a decision stays on top whatever the list below is filtered to.
  const openJobs = useQuery({
    queryKey: keys.dataJobs("open"),
    queryFn: () => dataJobs.list({ status: OPEN_STATUSES, limit: 20 }),
    refetchInterval: inFlight ? POLL_MS : 15_000,
  });
  const live = openJobs.data?.rows ?? [];

  const request = { direction: dir === "all" ? undefined : dir, status: FILTER_STATUS[filter], q: search.trim() };
  const list = useInfiniteQuery({
    queryKey: keys.dataJobs(request),
    queryFn: ({ pageParam }) => dataJobs.list({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    refetchInterval: inFlight ? POLL_MS : false,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const filtered = filter !== "all" || dir !== "all" || request.q !== "";

  const prune = useMutation({
    mutationFn: () => dataJobs.prune(PRUNE_DAYS),
    onSuccess: (r) => { setDialog(null); refresh(); toast.success(r.deleted ? `${plural(r.deleted, "job")} cleared` : "Nothing to clear", r.deleted ? undefined : `No finished job is older than ${PRUNE_DAYS} days.`); },
    onError: (e) => toast.error("Could not clear the old jobs", actionError(e)),
  });

  const cols: Col<DataJobRow>[] = [
    { key: "job", header: "Job", cell: (j) => <JobTitle j={j} /> },
    { key: "status", header: "Status", cell: (j) => <JobStatusCell j={j} /> },
    { key: "rows", header: "Rows", align: "right", cell: (j) => <RowsCell j={j} />, hide: "md" },
    { key: "started", header: "Started", cell: (j) => <span className="text-text-muted" title={j.started_at ? formatDateTime(j.started_at) : undefined}>{j.started_at ? rel(j.started_at) : "Waiting"}</span> },
    { key: "dur", header: "Took", cell: (j) => <span className="text-text-faint tnum">{isLive(j.status) ? "…" : duration(j)}</span>, hide: "lg" },
    { key: "by", header: "By", cell: (j) => <span className="text-text-muted">{j.created_by ?? "—"}</span>, hide: "xl" },
  ];

  return (
    <PageFrame
      title="Import & export"
      description="Every bulk import and export across all tables, as background jobs. Start one here or from any table in the Data Browser."
      actions={<>
        <PurgeButton label="Clear old" onClick={() => setDialog("prune")} />
        <Button icon={<ArrowUpFromLine size={14} />} onClick={() => setDialog("Export")}>Export</Button>
        <Button variant="primary" icon={<ArrowDownToLine size={14} />} onClick={() => setDialog("Import")}>Import</Button>
      </>}
    >
      {live.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {live.map((j) => {
            const f = figures(j);
            const review = needsReview(j.status);
            return (
              <button key={j.id} type="button" onClick={() => setOpen(j.id)} className={cn("flex flex-col gap-2.5 rounded-xl border bg-surface p-4 text-left shadow-card", review ? "border-warning/50 hover:border-warning" : "border-accent-500/50 hover:border-accent-500")}>
                <span className="flex items-center gap-2"><JobTitle j={j} /><span className="ml-auto"><JobStatusCell j={j} /></span></span>
                {review ? (
                  <span className="text-[12.5px] text-text-muted">{f.failed > 0 ? `${plural(f.failed, "row")} of ${formatNumber(f.total ?? 0)} have problems. ` : "Every row passed the check. "}Nothing is written until you commit it.</span>
                ) : (
                  <>
                    <Meter value={progressOf(j) || 0.02} />
                    <span className="flex justify-between text-[12.5px] text-text-faint tnum">
                      <span>{j.status === "Queued" ? "Waiting for a worker" : `${formatNumber(f.done)} of ${formatNumber(f.total ?? 0)} rows`}</span>
                      {j.status === "Running" && f.total ? <span>{Math.round(progressOf(j) * 100)}%</span> : null}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      )}
      <Toolbar right={total === null ? undefined : plural(total, "job")} search={<SearchInput value={q} onChange={setQ} placeholder="Table or person…" className="w-44 sm:w-64" />} pills={<FilterPills label="Status" value={filter} onChange={setFilter} items={[
          { value: "all", label: "All", count: countOf("all") },
          { value: "live", label: "Running", count: countOf("live"), tone: "accent" },
          { value: "attention", label: "Needs attention", count: countOf("attention"), tone: "warning" },
          { value: "done", label: "Completed", count: countOf("done"), tone: "success" },
        ]} />} filters={<Segmented label="Direction" value={dir} onChange={setDir} items={[{ value: "all", label: "Both" }, { value: "Import", label: "Imports" }, { value: "Export", label: "Exports" }]} />} active={dir !== "all" ? 1 : 0} onClear={() => setDir("all")} />
      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the jobs" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the jobs…</p>
      ) : (
        <>
          <DataTable
            label="Jobs"
            rows={rows}
            cols={cols}
            rowKey={(j) => j.id}
            onOpen={(j) => setOpen(j.id)}
            active={open}
            empty={filtered
              ? <EmptyState icon={<FileSpreadsheet size={20} />} title="No jobs match">Nothing fits the current filters or search.</EmptyState>
              : <EmptyState icon={<FileSpreadsheet size={20} />} title="No imports or exports yet" action={<Button variant="primary" icon={<ArrowDownToLine size={14} />} onClick={() => setDialog("Import")}>Start an import</Button>}>Imports and exports you start show up here with their progress and any row errors.</EmptyState>}
            card={(j) => (
              <span className="flex flex-col gap-2">
                <span className="flex items-center justify-between gap-2"><JobTitle j={j} /></span>
                <span className="flex items-center justify-between gap-2 text-[12.5px]"><JobStatusCell j={j} /><span className="text-text-faint">{j.started_at ? rel(j.started_at) : "waiting"}</span></span>
              </span>
            )}
          />
          {list.hasNextPage && <div className="flex justify-center"><Button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</Button></div>}
        </>
      )}
      {open && (
        <Sheet label="Job" onClose={() => setOpen(null)} width={600}>
          <JobSheet key={open} id={open} onClose={() => setOpen(null)} onOpenJob={setOpen} />
        </Sheet>
      )}
      {(dialog === "Import" || dialog === "Export") && <NewJobDialog direction={dialog} onClose={() => setDialog(null)} />}
      {dialog === "prune" && (
        <Confirm title="Clear old jobs?" icon={<Eraser size={16} />} confirm={prune.isPending ? "Clearing…" : "Clear"} onConfirm={() => { if (!prune.isPending) prune.mutate(); }} onClose={() => setDialog(null)}>
          <p>Removes finished jobs older than {PRUNE_DAYS} days, with their row errors. A job that is queued, running or waiting for review is never removed, and rows that were imported stay imported.</p>
        </Confirm>
      )}
    </PageFrame>
  );
}

function JobTitle({ j }: { j: DataJobRow }) {
  const imp = j.direction === "Import";
  const ex = exportSettings(j);
  const im = importSettings(j);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", imp ? "bg-info-bg text-info" : "bg-success-bg text-success")}>{imp ? <ArrowDownToLine size={15} /> : <ArrowUpFromLine size={15} />}</span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{imp ? "Import into" : "Export of"} <span className="font-mono text-[12.5px]">{j.table}</span></span>
        <span className="block truncate text-[12.5px] text-text-faint">{imp ? `${j.file_name ?? "File no longer available"} · ${im?.import_type ?? "insert"}` : `${(ex?.format ?? "csv").toUpperCase()} · ${plural(ex?.fields?.length ?? 0, "column")}${ex?.filters || ex?.search?.length ? " · filtered" : ""}`}</span>
      </span>
    </span>
  );
}

function JobStatusCell({ j }: { j: Pick<DataJobRow, "status" | "direction" | "stats"> }) {
  if (j.status === "Running") {
    const f = figures(j);
    return <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-accent-700 dark:text-accent-300"><Loader2 size={13} className="animate-spin" />{f.total ? `${Math.round(progressOf(j) * 100)}%` : "Running"}</span>;
  }
  return <Status tone={TONE[j.status]}>{LABEL[j.status]}</Status>;
}

function RowsCell({ j }: { j: DataJobRow }) {
  const f = figures(j);
  if (f.total === null) return <span className="text-text-faint">—</span>;
  if (j.direction === "Export") return <span className="tnum">{formatNumber(f.written)}</span>;
  return (
    <span className="tnum">
      {formatNumber(f.written)}
      {f.failed > 0 && <span className="text-danger"> · {formatNumber(f.failed)} failed</span>}
    </span>
  );
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const ERROR_CSV_CAP = 5000;

function JobSheet({ id, onClose, onOpenJob }: { id: string; onClose: () => void; onOpenJob: (id: string) => void }) {
  const toast = useToast();
  const refresh = useRefreshJobs();
  const { openTable } = useWorkspace();
  const replaceInput = useRef<HTMLInputElement>(null);
  const [showRaw, setShowRaw] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | "commit" | "resume">(null);
  const [busy, setBusy] = useState(false);

  const job = useQuery({
    queryKey: keys.dataJob(id),
    queryFn: () => dataJobs.get(id),
    refetchInterval: (q) => (q.state.data && isLive(q.state.data.status) ? POLL_MS : false),
  });
  const j = job.data;
  const imp = j?.direction === "Import";
  const f = j ? figures(j) : null;

  const errors = useInfiniteQuery({
    queryKey: keys.dataJobErrors(id),
    queryFn: ({ pageParam }) => dataJobs.rowErrors(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    enabled: !!j && imp && (f?.failed ?? 0) > 0 && !isLive(j.status),
  });
  const errorRows = useMemo(() => (errors.data?.pages ?? []).flatMap((p) => p.rows), [errors.data]);
  const errorTotal = errors.data?.pages[0]?.total ?? errorRows.length;

  if (job.isPending) return <p className="flex items-center gap-2 p-6 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the job…</p>;
  if (job.isError || !j || !f) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-[14px] font-medium">This job could not be opened.</p>
        <p className="text-[13px] text-text-muted">{loadError(job.error)}</p>
        <span className="flex gap-2"><Button onClick={() => void job.refetch()}>Try again</Button><Button variant="ghost" onClick={onClose}>Close</Button></span>
      </div>
    );
  }

  const im = importSettings(j);
  const ex = exportSettings(j);
  const review = needsReview(j.status);
  const canResume = imp && (j.status === "Failed" || j.status === "CompletedWithErrors");

  const run = async (fn: () => Promise<unknown>, done: string, failure: string, detail?: string) => {
    setBusy(true);
    try {
      await fn();
      refresh(id);
      void errors.refetch();
      toast.success(done, detail);
    } catch (e) {
      toast.error(failure, actionError(e));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const replaceFile = async (file: File) => run(async () => { const up = await uploadFile(file, { private: true }); await dataJobs.replaceFile(id, up.file_id); }, "File replaced", "Could not replace the file", "It is being checked again.");
  const runAgain = async () => {
    if (!ex) return;
    setBusy(true);
    try {
      const next = await dataJobs.startExport({ table: j.table, fields: ex.fields, format: ex.format, filters: ex.filters, search: ex.search });
      refresh();
      toast.info("Export queued", `${j.table} as ${ex.format.toUpperCase()}`);
      onOpenJob(next.id);
    } catch (e) {
      toast.error("Could not start the export", actionError(e));
    } finally {
      setBusy(false);
    }
  };
  const copyErrors = async () => {
    try {
      const all: ImportRowError[] = [];
      let after: string | null = null;
      do {
        const page = await dataJobs.rowErrors(id, after);
        all.push(...page.rows);
        after = page.next_cursor;
      } while (after && all.length < ERROR_CSV_CAP);
      const columns = [...new Set(all.flatMap((e) => Object.keys(e.raw_data ?? {})))];
      const csv = [["row", "error", ...columns].join(","), ...all.map((e) => [e.row_number, e.error, ...columns.map((k) => e.raw_data?.[k])].map(csvCell).join(","))].join("\n");
      await copyText(csv);
      toast.success("Errors copied as CSV", after ? `The first ${formatNumber(all.length)} rows.` : plural(all.length, "row"));
    } catch (e) {
      toast.error("Could not copy the errors", actionError(e));
    }
  };

  return (
    <SheetFrame
      title={<>{imp ? "Import into" : "Export of"} <span className="font-mono">{j.table}</span></>}
      subtitle={<span className="flex flex-wrap items-center gap-2"><JobStatusCell j={j} /><span>· {j.created_by ?? "unknown"}</span>{j.started_at && <span>· {rel(j.started_at)}</span>}</span>}
      leading={<span className={cn("flex h-10 w-10 items-center justify-center rounded-lg", imp ? "bg-info-bg text-info" : "bg-success-bg text-success")}>{imp ? <ArrowDownToLine size={18} /> : <ArrowUpFromLine size={18} />}</span>}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" icon={<Table2 size={14} />} onClick={() => openTable(j.table)}>Open {j.table}</Button>
        <span className="flex-1" />
        {imp && review && <>
          <input ref={replaceInput} type="file" accept=".csv,.xlsx,text/csv" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void replaceFile(file); }} />
          <Button variant="secondary" icon={<FileUp size={14} />} disabled={busy} onClick={() => replaceInput.current?.click()}>Replace file</Button>
          <Button variant="primary" icon={<CheckCheck size={14} />} disabled={busy} onClick={() => setConfirm("commit")}>Commit import</Button>
        </>}
        {canResume && <>
          <Button variant="secondary" icon={<ArrowDownToLine size={14} />} onClick={() => openTable(j.table, null, "import")}>New import</Button>
          <Button variant="primary" icon={<RotateCcw size={14} />} disabled={busy} onClick={() => setConfirm("resume")}>Retry failed rows</Button>
        </>}
        {!imp && j.status === "Completed" && (
          j.download_url
            ? <Button variant="primary" icon={<Download size={14} />} onClick={() => window.location.assign(j.download_url!)}>Download {(ex?.format ?? "csv").toUpperCase()}</Button>
            : <Button variant="secondary" icon={<Loader2 size={14} className={cn(j.scan_pending && "animate-spin")} />} disabled>{j.scan_pending ? "Waiting for the virus scan" : "File unavailable"}</Button>
        )}
        {!imp && j.status === "Failed" && <Button variant="primary" icon={<RotateCcw size={14} />} disabled={busy} onClick={() => void runAgain()}>Run again</Button>}
      </>}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {review && (
          <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2.5 text-[13px] text-warning">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>The file has been read and checked, and <strong>nothing has been written yet</strong>. {f.failed > 0 ? `${plural(f.failed, "row")} would fail. ` : "Every row passed. "}{f.failed > 0 && im?.on_error === "abort" ? "This import stops at the first error, so replace the file with a corrected one first." : "Commit to write the rows, or replace the file."}</span>
          </p>
        )}
        {isLive(j.status) && (
          <div className="flex flex-col gap-2">
            <Meter value={progressOf(j) || 0.02} />
            <p className="flex justify-between text-[12.5px] text-text-faint tnum"><span>{j.status === "Queued" ? "Queued — it starts when a worker is free" : `${formatNumber(f.done)} of ${formatNumber(f.total ?? 0)} rows`}</span><span>{duration(j)}</span></p>
          </div>
        )}
        {j.error && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2.5 text-[13px] text-danger"><CircleAlert size={15} className="mt-0.5 shrink-0" />{j.error}</p>}
        <div className="grid grid-cols-3 gap-2">
          {(imp
            ? [["Rows in file", f.total], ["Written", review ? null : f.written], ["Failed", f.total === null ? null : f.failed]]
            : [["Rows", f.total], ["Written to file", f.total === null ? null : f.written], ["Columns", ex?.fields?.length ?? 0]]
          ).map(([l, n]) => (
            <div key={l as string} className="rounded-lg border border-border px-3 py-2">
              <p className="text-[12px] text-text-faint">{l}</p>
              <p className={cn("text-[20px] font-semibold tnum", l === "Failed" && Number(n) > 0 && "text-danger")}>{n === null ? "—" : formatNumber(Number(n))}</p>
            </div>
          ))}
        </div>
        {imp && f.failed > 0 && (
          <Section
            title={`Row errors · ${formatNumber(errors.isSuccess ? errorTotal : f.failed)}`}
            description={review ? "These rows would fail if you committed now." : im?.on_error === "skip" ? "These rows were skipped; everything else was written." : "The import stopped at the first error."}
            aside={<Button size="sm" variant="ghost" icon={<Copy size={13} />} disabled={!errors.isSuccess} onClick={() => void copyErrors()}>Copy as CSV</Button>}
          >
            {errors.isError ? (
              <p className="text-[13px] text-text-muted">{loadError(errors.error)} <button type="button" className="underline" onClick={() => void errors.refetch()}>Try again</button></p>
            ) : errors.isPending ? (
              <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={13} className="animate-spin" /> Loading the errors…</p>
            ) : (
              <>
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {errorRows.map((e) => (
                    <li key={e.id} className="text-[13px]">
                      <button type="button" onClick={() => setShowRaw(showRaw === e.id ? null : e.id)} className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left hover:bg-hover">
                        <span className="w-14 shrink-0 font-mono text-[12px] text-text-faint">row {e.row_number}</span>
                        <span className="flex-1 text-danger">{e.error ?? "Failed"}</span>
                      </button>
                      {showRaw === e.id && (
                        <div className="border-t border-border bg-sunken px-3.5 py-2.5"><KV items={Object.entries(e.raw_data ?? {}).map(([k, v]) => [<span className="font-mono text-[12px]">{k}</span>, v !== null && v !== "" && v !== undefined ? <span className="font-mono text-[12.5px]">{String(v)}</span> : <span className="text-text-faint">empty</span>])} /></div>
                      )}
                    </li>
                  ))}
                </ul>
                {errors.hasNextPage && <div className="mt-2 flex justify-center"><Button size="sm" disabled={errors.isFetchingNextPage} onClick={() => void errors.fetchNextPage()}>{errors.isFetchingNextPage ? "Loading…" : "Show more"}</Button></div>}
              </>
            )}
          </Section>
        )}
        <Section title="Settings">
          <KV items={imp ? [
            ["File", j.file_name ?? "No longer available"],
            ["Mode", <Badge>{im?.import_type ?? "insert"}</Badge>],
            ...(im?.match_on?.length ? [["Match on", <span className="flex gap-1">{im.match_on.map((m) => <Mono key={m}>{m}</Mono>)}</span>] as [string, React.ReactNode]] : []),
            ["On error", im?.on_error === "skip" ? "Skip the row, keep going" : "Stop and roll back"],
          ] : [
            ["Format", (ex?.format ?? "csv").toUpperCase()],
            ["Columns", <span className="flex flex-wrap gap-1">{(ex?.fields ?? []).map((c) => <Mono key={c}>{c}</Mono>)}</span>],
            ["Rows", ex?.filters || ex?.search?.length ? "Matching the filters below" : "Every row"],
          ]} />
          {imp && im?.column_mapping && Object.keys(im.column_mapping).length > 0 && (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-border bg-sunken text-left text-[12px] text-text-faint"><th className="px-3 py-1.5 font-medium">Column in file</th><th className="px-3 py-1.5 font-medium">Field</th></tr></thead>
                <tbody>{Object.entries(im.column_mapping).map(([a, b]) => <tr key={a} className="border-b border-border last:border-0"><td className="px-3 py-1.5">{a}</td><td className="px-3 py-1.5 font-mono text-[12.5px]">→ {b}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {!imp && ex?.filters && <CodeBlock code={JSON.stringify(ex.filters, null, 2)} />}
          {!imp && ex?.search && ex.search.length > 0 && <p className="text-[12.5px] text-text-muted">Search: {ex.search.map((t) => <Mono key={t}>{t}</Mono>)}</p>}
        </Section>
        {j.status === "CompletedWithErrors" && f.failed > 0 && <p className="flex items-start gap-2 text-[12.5px] text-text-faint"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> Retrying runs the failed rows again from the data already read, so a row that failed on a bad value fails again. To fix those, correct the file and import it again in <span className="font-mono">upsert</span> mode: rows that made it in are matched and updated, not duplicated.</p>}
      </div>
      {confirm === "commit" && (
        <Confirm title="Commit this import?" icon={<CheckCheck size={16} />} confirm={busy ? "Writing…" : "Commit and write"} onConfirm={() => { if (!busy) void run(() => dataJobs.commit(id), "Import started", "Could not commit the import", "It is writing the rows now."); }} onClose={() => setConfirm(null)}>
          <p>Writes the rows to <span className="font-mono">{j.table}</span>. {f.failed > 0 ? (im?.on_error === "skip" ? `${plural(f.failed, "row")} with problems will be skipped.` : `${plural(f.failed, "row")} have problems and this import stops at the first error, so it is likely to fail and roll back.`) : "Every row passed the check."} Once it starts it cannot be undone from here.</p>
        </Confirm>
      )}
      {confirm === "resume" && (
        <Confirm title="Retry the failed rows?" icon={<RotateCcw size={16} />} confirm={busy ? "Starting…" : "Retry"} onConfirm={() => { if (!busy) void run(() => dataJobs.resume(id), "Retry started", "Could not retry the import"); }} onClose={() => setConfirm(null)}>
          <p>Runs the rows that did not make it in again, using the data already read from the file. Rows that failed on a bad value will fail again; correct the file and start a new import for those.</p>
        </Confirm>
      )}
    </SheetFrame>
  );
}

function NewJobDialog({ direction, onClose }: { direction: "Import" | "Export"; onClose: () => void }) {
  const list = useTableList();
  const tables = list.items.filter((t) => t.applied && (direction === "Export" || !t.readOnly));
  const { openTable } = useWorkspace();
  const [chosen, setChosen] = useState("");
  const t = chosen || tables[0]?.table || "";
  const go = () => { onClose(); openTable(t, null, direction === "Import" ? "import" : "export"); };
  return (
    <Dialog title={direction === "Import" ? "Import into a table" : "Export a table"} description={direction === "Import" ? "You'll map the file's columns to fields and see every problem before anything is written." : "Narrow it with filters in the Data Browser first, or export everything."} icon={direction === "Import" ? <ArrowDownToLine size={16} /> : <ArrowUpFromLine size={16} />} onClose={onClose} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!t} onClick={go}>Continue</Button></>}>
      {list.error ? (
        <p className="text-[13px] text-text-muted">{loadError(list.error)}</p>
      ) : list.loading ? (
        <p className="text-[13px] text-text-faint">Loading the tables…</p>
      ) : tables.length === 0 ? (
        <p className="text-[13px] text-text-muted">No table is ready for this yet. A table appears once its schema has been migrated.</p>
      ) : (
        <Field label="Table" htmlFor="nj-t">
          <Select id="nj-t" value={t} onChange={(e) => setChosen(e.target.value)} autoFocus>
            {tables.map((x) => <option key={x.table} value={x.table}>{x.plugin}.{x.table}</option>)}
          </Select>
        </Field>
      )}
    </Dialog>
  );
}

