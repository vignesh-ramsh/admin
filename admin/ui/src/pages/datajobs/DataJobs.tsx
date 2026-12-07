import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, CircleAlert, Copy, Download, Eraser, FileSpreadsheet, Loader2, RotateCcw, Table2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatDateTime, formatNumber, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { copyText } from "../../lib/hooks";
import { addJob, focusStore, isLive, jobsStore, type DataJobRec, type JobStatus } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { useMockTables as useTables } from "../../data/mock";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge, type Tone } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Field, SearchInput, Select } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Meter, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";

const TONE: Record<JobStatus, Tone> = { Queued: "neutral", PendingReview: "warning", Running: "accent", Completed: "success", CompletedWithErrors: "warning", Failed: "danger" };
const LABEL: Record<JobStatus, string> = { Queued: "Queued", PendingReview: "Needs review", Running: "Running", Completed: "Completed", CompletedWithErrors: "Completed with errors", Failed: "Failed" };
type Filter = "all" | "live" | "attention" | "done";

const duration = (j: DataJobRec) => {
  if (!j.started_at) return "—";
  const ms = new Date(j.finished_at ?? NOW.toISOString()).getTime() - new Date(j.started_at).getTime();
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};

export function DataJobsPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const jobs = jobsStore.use();
  const focus = focusStore.use();
  const [filter, setFilter] = useState<Filter>("all");
  const [dir, setDir] = useState<"all" | "Import" | "Export">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "Import" | "Export" | "prune">(null);

  useEffect(() => {
    if (focus?.kind === "job") { setOpen(focus.id); focusStore.set(null); }
  }, [focus]);

  const old = jobs.filter((j) => !isLive(j.status) && j.started_at && NOW.getTime() - new Date(j.started_at).getTime() > 30 * 86400000);
  const attention = (j: DataJobRec) => j.status === "Failed" || j.status === "CompletedWithErrors" || j.status === "PendingReview";
  const rows = useMemo(() => jobs.filter((j) => {
    if (dir !== "all" && j.direction !== dir) return false;
    if (filter === "live" && !isLive(j.status)) return false;
    if (filter === "attention" && !attention(j)) return false;
    if (filter === "done" && j.status !== "Completed") return false;
    const t = q.trim().toLowerCase();
    return !t || `${j.table} ${j.file ?? ""} ${j.created_by}`.toLowerCase().includes(t);
  }), [jobs, dir, filter, q]);
  const live = jobs.filter((j) => isLive(j.status));

  const cols: Col<DataJobRec>[] = [
    { key: "job", header: "Job", cell: (j) => <JobTitle j={j} /> },
    { key: "status", header: "Status", cell: (j) => <JobStatusCell j={j} />, sort: (a, b) => a.status.localeCompare(b.status) },
    { key: "rows", header: "Rows", align: "right", cell: (j) => <RowsCell j={j} />, sort: (a, b) => (a.total ?? 0) - (b.total ?? 0), hide: "md" },
    { key: "started", header: "Started", cell: (j) => <span className="text-text-muted" title={j.started_at ? formatDateTime(j.started_at) : undefined}>{j.started_at ? rel(j.started_at) : "Waiting"}</span>, sort: (a, b) => (a.started_at ?? "9").localeCompare(b.started_at ?? "9") },
    { key: "dur", header: "Took", cell: (j) => <span className="text-text-faint tnum">{isLive(j.status) ? "…" : duration(j)}</span>, hide: "lg" },
    { key: "by", header: "By", cell: (j) => <span className="text-text-muted">{j.created_by}</span>, hide: "xl" },
  ];
  const openJob = jobs.find((j) => j.id === open);

  return (
    <PageFrame
      title="Import & export"
      description="Every bulk import and export across all tables, as background jobs. Start one here or from any table in the Data Browser."
      actions={<>
        <Button icon={<Eraser size={14} />} disabled={!old.length} onClick={() => setDialog("prune")} className="max-sm:hidden">Clear old</Button>
        <Button icon={<ArrowUpFromLine size={14} />} onClick={() => setDialog("Export")}>Export</Button>
        <Button variant="primary" icon={<ArrowDownToLine size={14} />} onClick={() => setDialog("Import")}>Import</Button>
      </>}
    >
      {live.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {live.map((j) => (
            <button key={j.id} type="button" onClick={() => setOpen(j.id)} className="flex flex-col gap-2.5 rounded-xl border border-accent-500/50 bg-surface p-4 text-left shadow-card hover:border-accent-500">
              <span className="flex items-center gap-2"><JobTitle j={j} /><span className="ml-auto"><JobStatusCell j={j} /></span></span>
              <Meter value={j.total ? j.processed / j.total : 0.02} />
              <span className="flex justify-between text-[12.5px] text-text-faint tnum">
                <span>{j.status === "Queued" ? "Starts when the running job finishes" : `${formatNumber(j.processed)} of ${formatNumber(j.total ?? 0)} rows`}</span>
                {j.status === "Running" && j.total ? <span>{Math.round((j.processed / j.total) * 100)}%</span> : null}
              </span>
            </button>
          ))}
        </div>
      )}
      <Toolbar right={plural(rows.length, "job")}>
        <SearchInput value={q} onChange={setQ} placeholder="Table, file, person…" className="w-full sm:w-64" />
        <FilterPills label="Status" value={filter} onChange={setFilter} items={[
          { value: "all", label: "All", count: jobs.length },
          { value: "live", label: "Running", count: live.length, tone: "accent" },
          { value: "attention", label: "Needs attention", count: jobs.filter(attention).length, tone: "warning" },
          { value: "done", label: "Completed", count: jobs.filter((j) => j.status === "Completed").length, tone: "success" },
        ]} />
        <Segmented label="Direction" value={dir} onChange={setDir} items={[{ value: "all", label: "Both" }, { value: "Import", label: "Imports" }, { value: "Export", label: "Exports" }]} />
      </Toolbar>
      <DataTable
        label="Jobs"
        rows={rows}
        cols={cols}
        rowKey={(j) => j.id}
        onOpen={(j) => setOpen(j.id)}
        active={open}
        defaultSort={{ key: "started", desc: true }}
        empty={<EmptyState icon={<FileSpreadsheet size={20} />} title="No jobs match">Imports and exports you start show up here with their progress and any row errors.</EmptyState>}
        card={(j) => (
          <span className="flex flex-col gap-2">
            <span className="flex items-center justify-between gap-2"><JobTitle j={j} /></span>
            <span className="flex items-center justify-between gap-2 text-[12.5px]"><JobStatusCell j={j} /><span className="text-text-faint">{j.started_at ? rel(j.started_at) : "waiting"}</span></span>
          </span>
        )}
      />
      {openJob && (
        <Sheet label="Job" onClose={() => setOpen(null)} width={600}>
          <JobSheet key={openJob.id} j={openJob} onClose={() => setOpen(null)} />
        </Sheet>
      )}
      {(dialog === "Import" || dialog === "Export") && <NewJobDialog direction={dialog} onClose={() => setDialog(null)} />}
      {dialog === "prune" && (
        <Confirm title={`Clear ${plural(old.length, "old job")}?`} icon={<Eraser size={16} />} confirm="Clear" onConfirm={() => { jobsStore.set((js) => js.filter((j) => !old.includes(j))); setDialog(null); toast.success(`${plural(old.length, "job")} cleared`); }} onClose={() => setDialog(null)}>
          <p>Removes finished jobs older than 30 days, with their row errors and export files. Rows that were imported stay imported.</p>
        </Confirm>
      )}
    </PageFrame>
  );
}

function JobTitle({ j }: { j: DataJobRec }) {
  const imp = j.direction === "Import";
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", imp ? "bg-info-bg text-info" : "bg-success-bg text-success")}>{imp ? <ArrowDownToLine size={15} /> : <ArrowUpFromLine size={15} />}</span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{imp ? "Import into" : "Export of"} <span className="font-mono text-[12.5px]">{j.table}</span></span>
        <span className="block truncate text-[12.5px] text-text-faint">{imp ? `${j.file ?? "—"} · ${j.import_type}` : `${(j.format ?? "csv").toUpperCase()} · ${plural(j.fields?.length ?? 0, "column")}${j.filters ? " · filtered" : ""}`}</span>
      </span>
    </span>
  );
}

function JobStatusCell({ j }: { j: DataJobRec }) {
  if (j.status === "Running") return <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-accent-700 dark:text-accent-300"><Loader2 size={13} className="animate-spin" />{j.total ? `${Math.round((j.processed / j.total) * 100)}%` : "Running"}</span>;
  return <Status tone={TONE[j.status]}>{LABEL[j.status]}</Status>;
}

function RowsCell({ j }: { j: DataJobRec }) {
  if (j.total === null) return <span className="text-text-faint">—</span>;
  if (j.direction === "Export") return <span className="tnum">{formatNumber(j.processed)}</span>;
  return (
    <span className="tnum">
      {formatNumber(j.processed - j.failed)}
      {j.failed > 0 && <span className="text-danger"> · {j.failed} failed</span>}
    </span>
  );
}

function JobSheet({ j, onClose }: { j: DataJobRec; onClose: () => void }) {
  const toast = useToast();
  const { openTable } = useWorkspace();
  const imp = j.direction === "Import";
  const [showRaw, setShowRaw] = useState<number | null>(null);
  const errorsCsv = () => {
    const keys = [...new Set(j.errors.flatMap((e) => Object.keys(e.raw)))];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    return [["row", "error", ...keys].join(","), ...j.errors.map((e) => [String(e.row_number), e.error, ...keys.map((k) => e.raw[k] ?? "")].map(esc).join(","))].join("\n");
  };
  const rerun = () => {
    const job = addJob({ table: j.table, direction: "Export", format: j.format, fields: j.fields, filters: j.filters ?? null });
    toast.info("Export queued", `${j.table} as ${(j.format ?? "csv").toUpperCase()}`);
    focusStore.set({ kind: "job", id: job.id });
  };
  return (
    <SheetFrame
      title={<>{imp ? "Import into" : "Export of"} <span className="font-mono">{j.table}</span></>}
      subtitle={<span className="flex flex-wrap items-center gap-2"><JobStatusCell j={j} /><span>· {j.created_by}</span>{j.started_at && <span>· {rel(j.started_at)}</span>}</span>}
      leading={<span className={cn("flex h-10 w-10 items-center justify-center rounded-lg", imp ? "bg-info-bg text-info" : "bg-success-bg text-success")}>{imp ? <ArrowDownToLine size={18} /> : <ArrowUpFromLine size={18} />}</span>}
      onClose={onClose}
      footer={<>
        <Button variant="ghost" icon={<Table2 size={14} />} onClick={() => openTable(j.table)}>Open {j.table}</Button>
        <span className="flex-1" />
        {imp && (j.status === "Failed" || j.status === "CompletedWithErrors") && <Button variant="primary" icon={<RotateCcw size={14} />} onClick={() => openTable(j.table, null, "import")}>New import</Button>}
        {!imp && j.status === "Completed" && <Button variant="primary" icon={<Download size={14} />} onClick={() => toast.info("Download starts here", "In the console this is a signed link that expires after 15 minutes.")}>Download {(j.format ?? "csv").toUpperCase()}</Button>}
        {!imp && j.status === "Failed" && <Button variant="primary" icon={<RotateCcw size={14} />} onClick={rerun}>Run again</Button>}
      </>}
    >
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {isLive(j.status) && (
          <div className="flex flex-col gap-2">
            <Meter value={j.total ? j.processed / j.total : 0.02} />
            <p className="flex justify-between text-[12.5px] text-text-faint tnum"><span>{j.status === "Queued" ? "Queued — one job runs at a time per table" : `${formatNumber(j.processed)} of ${formatNumber(j.total ?? 0)} rows`}</span><span>{duration(j)}</span></p>
          </div>
        )}
        {j.error && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2.5 text-[13px] text-danger"><CircleAlert size={15} className="mt-0.5 shrink-0" />{j.error}</p>}
        <div className="grid grid-cols-3 gap-2">
          {(imp
            ? [["Rows in file", j.total], ["Written", j.total === null ? null : j.processed - j.failed], ["Failed", j.failed]]
            : [["Rows", j.total], ["Written to file", j.processed], ["Columns", j.fields?.length ?? 0]]
          ).map(([l, n]) => (
            <div key={l as string} className="rounded-lg border border-border px-3 py-2">
              <p className="text-[12px] text-text-faint">{l}</p>
              <p className={cn("text-[20px] font-semibold tnum", l === "Failed" && Number(n) > 0 && "text-danger")}>{n === null ? "—" : formatNumber(Number(n))}</p>
            </div>
          ))}
        </div>
        {imp && j.errors.length > 0 && (
          <Section title={`Row errors · ${j.errors.length}`} description={j.on_error === "skip" ? "These rows were skipped; everything else was written. Fix them in the file and import just these rows again." : "The import stopped at the first error."} aside={<Button size="sm" variant="ghost" icon={<Copy size={13} />} onClick={() => copyText(errorsCsv()).then(() => toast.success("Errors copied as CSV"))}>Copy as CSV</Button>}>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {j.errors.map((e) => (
                <li key={e.row_number} className="text-[13px]">
                  <button type="button" onClick={() => setShowRaw(showRaw === e.row_number ? null : e.row_number)} className="flex w-full items-start gap-3 px-3.5 py-2.5 text-left hover:bg-hover">
                    <span className="w-14 shrink-0 font-mono text-[12px] text-text-faint">row {e.row_number}</span>
                    <span className="flex-1 text-danger">{e.error}</span>
                  </button>
                  {showRaw === e.row_number && (
                    <div className="border-t border-border bg-sunken px-3.5 py-2.5"><KV items={Object.entries(e.raw).map(([k, v]) => [<span className="font-mono text-[12px]">{k}</span>, v ? <span className="font-mono text-[12.5px]">{v}</span> : <span className="text-text-faint">empty</span>])} /></div>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}
        <Section title="Settings">
          <KV items={imp ? [
            ["File", j.file ?? "—"],
            ["Mode", <Badge>{j.import_type}</Badge>],
            ...(j.match_on?.length ? [["Match on", <span className="flex gap-1">{j.match_on.map((m) => <Mono key={m}>{m}</Mono>)}</span>] as [string, React.ReactNode]] : []),
            ["On error", j.on_error === "skip" ? "Skip the row, keep going" : "Stop and roll back"],
          ] : [
            ["Format", (j.format ?? "csv").toUpperCase()],
            ["Columns", <span className="flex flex-wrap gap-1">{(j.fields ?? []).map((f) => <Mono key={f}>{f}</Mono>)}</span>],
            ["Rows", j.filters ? "Matching the filters below" : "Every row"],
          ]} />
          {imp && j.mapping && (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-border bg-sunken text-left text-[12px] text-text-faint"><th className="px-3 py-1.5 font-medium">Column in file</th><th className="px-3 py-1.5 font-medium">Field</th></tr></thead>
                <tbody>{Object.entries(j.mapping).map(([a, b]) => <tr key={a} className="border-b border-border last:border-0"><td className="px-3 py-1.5">{a}</td><td className="px-3 py-1.5 font-mono text-[12.5px]">→ {b}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          {!imp && j.filters && <CodeBlock code={JSON.stringify(j.filters, null, 2)} />}
        </Section>
        {j.status === "CompletedWithErrors" && j.failed > 0 && <p className="flex items-start gap-2 text-[12.5px] text-text-faint"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> Re-importing the whole file in <span className="font-mono">upsert</span> mode is safe: rows that made it in are matched and updated, not duplicated.</p>}
      </div>
    </SheetFrame>
  );
}

function NewJobDialog({ direction, onClose }: { direction: "Import" | "Export"; onClose: () => void }) {
  const tables = useTables().filter((t) => t.applied && (direction === "Export" || !t.readOnly));
  const { openTable } = useWorkspace();
  const [t, setT] = useState(direction === "Import" ? "customer" : "employee");
  const go = () => { onClose(); openTable(t, null, direction === "Import" ? "import" : "export"); };
  return (
    <Dialog title={direction === "Import" ? "Import into a table" : "Export a table"} description={direction === "Import" ? "You'll map the file's columns to fields and see every problem before anything is written." : "Narrow it with filters in the Data Browser first, or export everything."} icon={direction === "Import" ? <ArrowDownToLine size={16} /> : <ArrowUpFromLine size={16} />} onClose={onClose} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go}>Continue</Button></>}>
      <Field label="Table" htmlFor="nj-t">
        <Select id="nj-t" value={t} onChange={(e) => setT(e.target.value)} autoFocus>
          {tables.map((x) => <option key={x.table} value={x.table}>{x.plugin}.{x.table} ({formatNumber(x.count)} rows)</option>)}
        </Select>
      </Field>
    </Dialog>
  );
}
