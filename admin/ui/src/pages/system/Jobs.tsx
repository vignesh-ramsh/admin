import { useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CircleAlert, CircleCheck, CircleX, Clock, Copy, History, Loader2, Play, Timer, Wand2, X } from "lucide-react";
import { jobs as jobsApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { JobRun, RecentRun, RunStatus, ScheduledJob } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { copyText, useDebounced, useLocalState, usePhone } from "../../lib/hooks";
import { POLL_MS, RUN_LABEL, RUN_TONE, inFlight, runBar, lastLine, useJobStats, whenOf } from "../../data/jobs";
import { usePageCrumb } from "../../shell/crumbs";
import type { Tone } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, SearchInput, Select } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, TabsBar, Toolbar, rel, type Col, InfiniteFooter } from "../kit";
import { describeCron, fmtDuration, fmtUtc, nextRuns, parseCron } from "./cron";

type Tab = "scheduled" | "log";
const took = (ms: number | null | undefined) => (ms === null || ms === undefined ? "—" : fmtDuration(ms));
const nextAt = (cron: string) => { const c = parseCron(cron); return typeof c === "string" ? null : nextRuns(c, new Date(), 1)[0] ?? null; };

function RunStrip({ runs, n = 12 }: { runs: RecentRun[]; n?: number }) {
  const shown = runs.slice(0, n).reverse();
  return (
    <span className="flex items-end gap-[3px]" aria-label={`Last ${shown.length} runs: ${shown.filter((r) => r.status === "failed").length} failed`}>
      {Array.from({ length: n - shown.length }, (_, i) => <span key={`e${i}`} className="h-4 w-[5px] rounded-[2px] bg-sunken" />)}
      {shown.map((r) => <span key={r.id} title={`${RUN_LABEL[r.status]} · ${rel(whenOf(r))} · ${took(r.duration_ms)}`} className={cn("h-4 w-[5px] rounded-[2px]", runBar(r))} />)}
    </span>
  );
}

/** Runs a scheduled task now. Only there while its latest run is a failed one. */
function RunNow({ task, primary }: { task: ScheduledJob | undefined; primary?: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: (name: string) => jobsApi.runFailed(name),
    onSuccess: (_, name) => toast.success("Job queued", `${name} runs as soon as a worker is free.`),
    onError: (e) => toast.error("Could not run the job", actionError(e)),
    onSettled: () => Promise.all([keys.scheduledJobs, keys.jobStats, ["job-log"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
  if (!task || task.last_status !== "failed" || task.recent_runs.some(inFlight)) return null;
  return <Button variant={primary ? "primary" : "secondary"} size={primary ? "sm" : "xs"} icon={<Play size={primary ? 14 : 12} />} loading={run.isPending} onClick={() => run.mutate(task.task_name)}>Run now</Button>;
}

export function JobsPage() {
  usePageCrumb(null, []);
  const phone = usePhone();
  const [tab, setTab] = useLocalState<Tab>("admin-jobs-tab", "scheduled");
  const stats = useJobStats();
  const sched = useQuery({ queryKey: keys.scheduledJobs, queryFn: jobsApi.scheduled, staleTime: 15_000, refetchInterval: (q) => (q.state.data?.some((s) => s.recent_runs.some(inFlight)) ? POLL_MS : false) });
  const [openRun, setOpenRun] = useState<{ id: string; initial?: JobRun } | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState("");
  const [tester, setTester] = useState(false);

  const s = stats.data;
  const scheduled = sched.data ?? [];
  const next = scheduled.map((j) => ({ j, at: nextAt(j.cron) })).filter((x) => x.at).sort((a, b) => a.at!.getTime() - b.at!.getTime())[0];
  const logCount = s ? s.counts.Queued + s.counts.Running + s.counts.success + s.counts.failed : undefined;
  const task = openTask ? scheduled.find((x) => x.task_name === openTask) : undefined;
  const tiles: { label: string; value: React.ReactNode; sub: React.ReactNode; tone?: Tone; icon: React.ReactNode; onClick?: () => void }[] = [
    { label: "Runs, last 24 h", value: s ? s.runs_24h : "—", sub: s ? plural(s.manual_24h, "manual run") : "", icon: <History size={15} /> },
    { label: "Failed, last 24 h", value: s ? s.failed_24h : "—", sub: !s ? "" : s.latest_failed ? `Latest: ${s.latest_failed.task_name}` : "All green", tone: s && s.failed_24h ? "danger" : s ? "success" : undefined, icon: s && s.failed_24h ? <CircleX size={15} /> : <CircleCheck size={15} />, onClick: s?.latest_failed ? () => setOpenRun({ id: s.latest_failed!.id }) : undefined },
    { label: "Running now", value: s ? s.counts.Running : "—", sub: !s ? "" : s.counts.Queued ? `${s.counts.Queued} waiting for a worker` : s.counts.Running ? "Workers busy" : "Workers idle", tone: s && s.counts.Running ? "accent" : undefined, icon: <Loader2 size={15} className={s && s.counts.Running ? "animate-spin" : ""} /> },
    { label: "Next up", value: next ? rel(next.at!.toISOString()).replace(/^in /, "") : "—", sub: next?.j.task_name ?? "", icon: <CalendarClock size={15} />, onClick: next ? () => { setTab("scheduled"); setOpenTask(next.j.task_name); } : undefined },
  ];

  const tilesEl = (
    <div className={cn(phone ? "scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4" : "grid grid-cols-2 gap-3 lg:grid-cols-4")}>
        {tiles.map((t) => {
          const body = (
            <>
              <span className="flex items-center gap-1.5 text-[12.5px] text-text-muted"><span className={cn(t.tone === "danger" ? "text-danger" : t.tone === "success" ? "text-success" : t.tone === "accent" ? "text-accent-text" : "text-text-faint")}>{t.icon}</span>{t.label}</span>
              <span className={cn("tnum text-[22px] font-semibold leading-tight", t.tone === "danger" && "text-danger")}>{t.value}</span>
              <span className="truncate text-[12px] text-text-faint">{t.sub}</span>
            </>
          );
          return t.onClick
            ? <button key={t.label} type="button" onClick={t.onClick} className="flex min-w-0 flex-col gap-1 max-sm:w-40 max-sm:shrink-0 rounded-xl border border-border bg-surface p-3.5 text-left shadow-card transition-colors hover:border-border-strong">{body}</button>
            : <div key={t.label} className="flex min-w-0 flex-col gap-1 max-sm:w-40 max-sm:shrink-0 rounded-xl border border-border bg-surface p-3.5 shadow-card">{body}</div>;
        })}
      </div>
  );

  return (
    <PageFrame
      title="Jobs"
      description="Scheduled tasks and every run of them, from both relay and lineup workers."
      actions={!phone && <Button variant="ghost" icon={<Wand2 size={15} />} onClick={() => setTester(true)}>Cron helper</Button>}
      lead={phone ? tilesEl : undefined}
      tabs={<TabsBar end={phone ? <IconButton label="Cron helper" icon={<Wand2 size={16} />} onClick={() => setTester(true)} /> : undefined}><Tabs value={tab} onChange={setTab} items={[{ value: "scheduled", label: "Scheduled", count: sched.data?.length }, { value: "log", label: "Execution log", count: logCount }]} /></TabsBar>}
    >
      {!phone && tilesEl}
      {tab === "scheduled"
        ? <ScheduledTab query={sched} onOpen={setOpenTask} active={openTask} />
        : <LogTab stats={s} task={taskFilter} onTask={setTaskFilter} onOpen={(r) => setOpenRun({ id: r.id, initial: r })} active={openRun?.id ?? null} />}
      {task && (
        <Sheet label={task.task_name} onClose={() => setOpenTask(null)} width={560}>
          <TaskSheet s={task} onClose={() => setOpenTask(null)} onOpenRun={(id) => setOpenRun({ id })} onLog={() => { setOpenTask(null); setTaskFilter(task.task_name); setTab("log"); }} />
        </Sheet>
      )}
      {openRun && (
        <Sheet label="Run" onClose={() => setOpenRun(null)} width={620}>
          <RunSheet key={openRun.id} id={openRun.id} initial={openRun.initial} scheduled={scheduled} onClose={() => setOpenRun(null)} onTask={(name) => { setOpenRun(null); setTab("scheduled"); setOpenTask(name); }} />
        </Sheet>
      )}
      {tester && <CronTester onClose={() => setTester(false)} />}
    </PageFrame>
  );
}

/* ================= scheduled ================= */

function ScheduledTab({ query, onOpen, active }: { query: ReturnType<typeof useQuery<ScheduledJob[]>>; onOpen: (t: string) => void; active: string | null }) {
  const [q, setQ] = useState("");
  const [queue, setQueue] = useState("");
  const all = useMemo(() => query.data ?? [], [query.data]);
  const queues = [...new Set(all.map((s) => s.queue))].sort();
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all.map((s) => ({ ...s, human: describeCron(s.cron), next: nextAt(s.cron) })).filter((s) => (!queue || s.queue === queue) && (!t || `${s.task_name} ${s.human} ${s.cron}`.toLowerCase().includes(t)));
  }, [all, q, queue]);
  type Row = (typeof rows)[number];
  const failing = rows.filter((s) => s.last_status === "failed");

  const cols: Col<Row>[] = [
    { key: "task", header: "Task", className: "max-w-[300px]", cell: (s) => <span className="block min-w-0"><span className="block truncate font-mono text-[13px] font-medium">{s.task_name}</span><span className="block truncate text-[12.5px] text-text-faint">on {s.queue}</span></span>, sort: (a, b) => a.task_name.localeCompare(b.task_name) },
    { key: "when", header: "Schedule", cell: (s) => <span className="min-w-0"><span className="block truncate">{s.human}</span><span className="block font-mono text-[12px] text-text-faint">{s.cron}</span></span>, hide: "md" },
    { key: "recent", header: "Recent runs", cell: (s) => <RunStrip runs={s.recent_runs} />, hide: "lg" },
    { key: "last", header: "Last run", cell: (s) => { const r = s.recent_runs[0]; return r ? <span className="flex flex-col whitespace-nowrap"><Status tone={RUN_TONE[r.status]} pulse={inFlight(r)}>{inFlight(r) ? RUN_LABEL[r.status] : rel(whenOf(r))}</Status><span className="pl-3.5 text-[12px] text-text-faint">{inFlight(r) ? "now" : RUN_LABEL[r.status].toLowerCase() + (r.duration_ms === null ? "" : ` in ${took(r.duration_ms)}`)}</span></span> : <span className="text-text-faint">Never</span>; }, sort: (a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? "") },
    { key: "next", header: "Next run", cell: (s) => s.next ? <span className="flex flex-col whitespace-nowrap"><span>{rel(s.next.toISOString())}</span><span className="text-[12px] text-text-faint">{fmtUtc(s.next).replace(/^\w+ /, "")}</span></span> : "—", sort: (a, b) => (a.next?.getTime() ?? 0) - (b.next?.getTime() ?? 0) },
  ];
  if (query.isError) return <EmptyState icon={<CircleAlert size={20} />} title="Could not load the scheduled tasks" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{loadError(query.error)}</EmptyState>;
  if (query.isPending) return <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the scheduled tasks…</p>;
  return (
    <>
      {failing.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-[13px] text-danger">
          {failing.map((s) => (
            <div key={s.task_name} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CircleX size={15} className="shrink-0" />
              <span className="min-w-0 flex-1"><Mono className="!text-danger">{s.task_name}</Mono> failed on its last run, {rel(s.last_run_at)}.</span>
              <RunNow task={s} />
              <Button size="xs" variant="secondary" onClick={() => onOpen(s.task_name)}>Look</Button>
            </div>
          ))}
        </div>
      )}
      <Toolbar right={<span>Times are UTC · schedules are declared in code</span>} search={<SearchInput value={q} onChange={setQ} placeholder="Task or schedule…" className="w-44 sm:w-72" />} filters={queues.length > 1 ? <Select value={queue} onChange={(e) => setQueue(e.target.value)} aria-label="Queue" className="!w-auto"><option value="">All queues</option>{queues.map((x) => <option key={x}>{x}</option>)}</Select> : undefined} active={queue ? 1 : 0} onClear={() => setQueue("")} />
      <DataTable label="Scheduled tasks" rows={rows} cols={cols} rowKey={(s) => s.task_name} onOpen={(s) => onOpen(s.task_name)} active={active} defaultSort={{ key: "next", desc: false }}
        empty={all.length === 0
          ? <EmptyState icon={<CalendarClock size={20} />} title="No scheduled tasks">Tasks that run on a cron schedule appear here. Nothing is scheduled, or the job queue (lineup) is not installed.</EmptyState>
          : <EmptyState icon={<CalendarClock size={20} />} title="No scheduled tasks match" action={<Button onClick={() => { setQ(""); setQueue(""); }}>Clear filters</Button>}>Try another word.</EmptyState>}
        card={(s) => <span className="flex flex-col gap-1.5"><span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">{s.task_name}</span>{s.recent_runs[0] && <Status tone={RUN_TONE[s.recent_runs[0].status]}>{RUN_LABEL[s.recent_runs[0].status]}</Status>}</span><span className="text-[12.5px] text-text-muted">{s.human}</span><span className="flex items-center justify-between gap-2 text-[12px] text-text-faint"><RunStrip runs={s.recent_runs} n={10} /><span>Next {s.next ? rel(s.next.toISOString()) : "—"}</span></span></span>} />
    </>
  );
}

function TaskSheet({ s, onClose, onOpenRun, onLog }: { s: ScheduledJob; onClose: () => void; onOpenRun: (id: string) => void; onLog: () => void }) {
  const runs = s.recent_runs;
  const upcoming = (() => { const c = parseCron(s.cron); return typeof c === "string" ? [] : nextRuns(c, new Date(), 5); })();
  const done = runs.filter((r) => !inFlight(r));
  const ok = done.filter((r) => r.status === "success" && r.duration_ms !== null);
  const avg = ok.length ? ok.reduce((a, r) => a + (r.duration_ms ?? 0), 0) / ok.length : 0;
  const max = Math.max(1, ...runs.map((r) => r.duration_ms ?? 0));
  return (
    <SheetFrame title={<span className="font-mono">{s.task_name}</span>} subtitle={`Runs on the ${s.queue} queue`} onClose={onClose}
      footer={<><span className="flex-1" /><Button variant="secondary" icon={<History size={14} />} onClick={onLog}>All runs in the log</Button><RunNow task={s} primary /></>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <div className="rounded-xl border border-border bg-sunken/50 p-4">
          <p className="text-[15px] font-medium">{describeCron(s.cron)}</p>
          <p className="mt-0.5 font-mono text-[12.5px] text-text-faint">{s.cron}</p>
          <ol className="mt-3 flex flex-col gap-1 text-[13px]">
            {upcoming.map((d, i) => <li key={i} className="flex justify-between gap-3"><span className={i === 0 ? "font-medium" : "text-text-muted"}>{fmtUtc(d)}</span><span className="text-text-faint">{rel(d.toISOString())}</span></li>)}
          </ol>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {[["Success rate", done.length ? `${Math.round((done.filter((r) => r.status === "success").length / done.length) * 100)}%` : "—"], ["Typical run", avg ? fmtDuration(Math.round(avg)) : "—"], ["Runs shown", String(runs.length)]].map(([k, v]) => <div key={k} className="rounded-lg border border-border p-3"><p className="text-[12px] text-text-faint">{k}</p><p className="tnum text-[17px] font-semibold">{v}</p></div>)}
        </div>
        <Section title="Recent runs" description="Bar height is how long each run took.">
          {runs.length ? (
            <>
              <div className="flex h-16 items-end gap-1 rounded-lg border border-border px-2 pb-2 pt-3" aria-hidden>
                {runs.slice().reverse().map((r) => <button key={r.id} type="button" title={`${rel(whenOf(r))} · ${took(r.duration_ms)}`} onClick={() => onOpenRun(r.id)} className={cn("max-w-[18px] flex-1 rounded-sm transition-opacity hover:opacity-70", runBar(r))} style={{ height: `${Math.max(8, ((r.duration_ms ?? 0) / max) * 100)}%` }} />)}
              </div>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {runs.slice(0, 8).map((r) => (
                  <li key={r.id}><button type="button" onClick={() => onOpenRun(r.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-hover">
                    <Status tone={RUN_TONE[r.status]} pulse={inFlight(r)}>{RUN_LABEL[r.status]}</Status>
                    <span className="flex-1 text-text-muted">{rel(whenOf(r))}</span>
                    <span className="tnum text-text-faint">{inFlight(r) ? "…" : took(r.duration_ms)}</span>
                  </button></li>
                ))}
              </ul>
            </>
          ) : <p className="text-[13px] text-text-faint">It hasn't run yet.</p>}
        </Section>
        <p className="flex items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted"><Clock size={13} className="mt-0.5 shrink-0" /> The schedule ships with the code that defines the task, so it can't be edited here.</p>
      </div>
    </SheetFrame>
  );
}

/* ================= log ================= */

type RunFilter = "all" | RunStatus;
function LogTab({ stats, task, onTask, onOpen, active }: { stats: ReturnType<typeof useJobStats>["data"]; task: string; onTask: (t: string) => void; onOpen: (r: JobRun) => void; active: string | null }) {
  const [st, setSt] = useState<RunFilter>("all");
  const [exec, setExec] = useState("");
  const [type, setType] = useState("");
  const [queue, setQueue] = useState("");
  const [q, setQ] = useState("");
  const search = useDebounced(q, 300);
  const request = { q: search.trim(), status: st === "all" ? undefined : st, executor: exec || undefined, jobType: type || undefined, queue: queue || undefined, task: task || undefined };
  const busy = !!stats && stats.counts.Queued + stats.counts.Running > 0;
  const list = useInfiniteQuery({
    queryKey: keys.jobLog(request),
    queryFn: ({ pageParam }) => jobsApi.log({ ...request, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    refetchInterval: busy ? POLL_MS : false,
  });
  const rows = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const c = stats?.counts;
  const filtered = request.q !== "" || st !== "all" || !!exec || !!type || !!queue || !!task;

  const cols: Col<JobRun>[] = [
    { key: "task", header: "Task", cell: (r) => <span className="min-w-0"><span className="block truncate font-mono text-[13px]">{r.task_name}</span>{r.error && <span className="block truncate text-[12px] text-danger">{lastLine(r.error)}</span>}</span> },
    { key: "status", header: "Status", cell: (r) => <Status tone={RUN_TONE[r.status]} pulse={r.status === "Running"}>{RUN_LABEL[r.status]}</Status> },
    { key: "type", header: "Started by", cell: (r) => r.job_type === "Scheduler" ? <span className="flex items-center gap-1.5 text-text-muted"><CalendarClock size={13} /> Schedule</span> : <span className="text-text-muted">{r.queued_by ?? "A task"}</span>, hide: "md" },
    { key: "exec", header: "Worker", cell: (r) => <span className="text-text-muted">{[r.executor, r.queue].filter(Boolean).join(" · ") || "—"}</span>, hide: "xl" },
    { key: "at", header: "Started", cell: (r) => <span className="text-text-muted" title={whenOf(r) ? formatDateTime(whenOf(r)!) : undefined}>{r.status === "Queued" ? "queued " : ""}{rel(whenOf(r))}</span> },
    { key: "dur", header: "Took", align: "right", cell: (r) => <span className="tnum text-text-muted">{inFlight(r) ? <Loader2 size={13} className="ml-auto animate-spin" /> : took(r.duration_ms)}</span>, hide: "md" },
  ];
  return (
    <>
      <Toolbar right={total === null ? undefined : <span className="tnum">{plural(total, "run")}</span>} search={<SearchInput value={q} onChange={setQ} placeholder="Task or error text…" className="w-44 sm:w-64" />} pills={<FilterPills label="Result" value={st} onChange={setSt} items={[{ value: "all", label: "All" }, { value: "failed", label: "Failed", count: c?.failed, tone: "danger" }, { value: "Running", label: "Running", count: c?.Running }, { value: "Queued", label: "Queued", count: c?.Queued }, { value: "success", label: "Succeeded", count: c?.success }, ...(c?.cancelled || st === "cancelled" ? [{ value: "cancelled" as const, label: "Cancelled", count: c?.cancelled }] : [])]} />} filters={<><Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Started by" className="!w-auto"><option value="">Schedule or manual</option><option value="Scheduler">Schedule</option><option value="Task">Manual / queued</option></Select><Select value={exec} onChange={(e) => setExec(e.target.value)} aria-label="Worker" className="!w-auto"><option value="">Any worker</option><option value="lineup">lineup</option><option value="relay">relay</option></Select>{(stats?.queues.length ?? 0) > 1 && <Select value={queue} onChange={(e) => setQueue(e.target.value)} aria-label="Queue" className="!w-auto"><option value="">Any queue</option>{stats!.queues.map((x) => <option key={x}>{x}</option>)}</Select>}{task && <button type="button" onClick={() => onTask("")} className="flex h-8 items-center gap-1.5 rounded-full border border-accent-500 bg-selected px-3 font-mono text-[12.5px]">{task}<X size={12} /></button>}</>} active={(type ? 1 : 0) + (exec ? 1 : 0) + (queue ? 1 : 0) + (task ? 1 : 0)} onClear={() => { setType(""); setExec(""); setQueue(""); onTask(""); }} />
      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the execution log" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the execution log…</p>
      ) : (
        <>
          <DataTable label="Execution log" rows={rows} cols={cols} rowKey={(r) => r.id} onOpen={onOpen} active={active}
            rowClassName={(r) => (r.status === "failed" ? "bg-danger-bg/30" : "")}
            empty={filtered
              ? <EmptyState icon={<History size={20} />} title="No runs match" action={<Button onClick={() => { setQ(""); setSt("all"); setExec(""); setType(""); setQueue(""); onTask(""); }}>Clear filters</Button>}>Older runs are removed after the log retention period.</EmptyState>
              : <EmptyState icon={<History size={20} />} title="No runs yet">Runs of scheduled and queued tasks appear here.</EmptyState>}
            card={(r) => <span className="flex flex-col gap-1"><span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-[13px]">{r.task_name}</span><Status tone={RUN_TONE[r.status]} pulse={r.status === "Running"}>{RUN_LABEL[r.status]}</Status></span><span className="text-[12px] text-text-faint">{rel(whenOf(r))} · {r.job_type === "Scheduler" ? "schedule" : r.queued_by ?? "a task"} · {took(r.duration_ms)}</span>{r.error && <span className="truncate text-[12px] text-danger">{lastLine(r.error)}</span>}</span>} />
          <InfiniteFooter query={list} count={rows.length} total={total} />
        </>
      )}
    </>
  );
}

function RunSheet({ id, initial, scheduled, onClose, onTask }: { id: string; initial?: JobRun; scheduled: ScheduledJob[]; onClose: () => void; onTask: (name: string) => void }) {
  const one = useQuery({ queryKey: keys.jobRun(id), queryFn: () => jobsApi.run(id), initialData: initial, staleTime: 2_000, refetchInterval: (q) => (q.state.data && inFlight(q.state.data) ? POLL_MS : false) });
  const r = one.data;
  if (!r) {
    return (
      <SheetFrame title="Run" onClose={onClose}>
        <div className="p-5">
          {one.isError
            ? <EmptyState icon={<CircleAlert size={20} />} title="Could not load this run" action={<Button onClick={() => void one.refetch()}>Try again</Button>}>{loadError(one.error)}</EmptyState>
            : <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading…</p>}
        </div>
      </SheetFrame>
    );
  }
  return <RunDetails r={r} task={scheduled.find((s) => s.task_name === r.task_name)} onClose={onClose} onTask={onTask} />;
}

function RunDetails({ r, task, onClose, onTask }: { r: JobRun; task: ScheduledJob | undefined; onClose: () => void; onTask: (name: string) => void }) {
  const last = lastLine(r.error);
  const [kind, ...msg] = last.split(": ");
  const hasPayload = r.payload !== null && r.payload !== undefined && !(typeof r.payload === "object" && Object.keys(r.payload as object).length === 0);
  return (
    <SheetFrame title={<span className="font-mono">{r.task_name}</span>} subtitle={<span className="flex items-center gap-2"><Status tone={RUN_TONE[r.status]} pulse={r.status === "Running"}>{RUN_LABEL[r.status]}</Status><span>{rel(whenOf(r))}</span></span>} onClose={onClose}
      footer={task ? <><Button variant="ghost" icon={<CalendarClock size={14} />} onClick={() => onTask(r.task_name)}>Schedule</Button><span className="flex-1" />{r.status === "failed" && <RunNow task={task} primary />}</> : undefined}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {r.status === "failed" && last && (
          <div className="rounded-xl border border-danger/40 bg-danger-bg p-4">
            <p className="flex items-center gap-2 font-mono text-[12.5px] font-semibold text-danger"><AlertTriangle size={14} /> {msg.length ? kind : "Failed"}</p>
            <p className="mt-1 text-[13.5px] text-danger">{msg.length ? msg.join(": ") : last}</p>
          </div>
        )}
        {r.status === "Running" && <p className="flex items-center gap-2 rounded-lg bg-selected px-3 py-2 text-[13px] text-accent-text"><Loader2 size={14} className="animate-spin" /> Running on {r.claimed_by ? `worker ${r.claimed_by}` : `a ${r.executor ?? "relay"} worker`}…</p>}
        {r.status === "Queued" && <p className="flex items-center gap-2 rounded-lg bg-sunken px-3 py-2 text-[13px] text-text-muted"><Clock size={14} /> Waiting for a worker to pick it up.</p>}
        <KV items={[
          ["Queued", r.queued_at ? `${formatDateTime(r.queued_at)} UTC` : "—"],
          ["Started", r.started_at ? `${formatDateTime(r.started_at)} UTC` : "—"],
          ["Finished", r.finished_at ? `${formatDateTime(r.finished_at)} UTC` : "—"],
          ["Took", inFlight(r) ? "—" : <span className="flex items-center gap-1"><Timer size={13} /> {took(r.duration_ms)}</span>],
          ["Started by", r.job_type === "Scheduler" ? "The schedule" : r.queued_by ?? "Another task"],
          ["Worker", <span>{r.executor ?? "—"} <span className="text-text-faint">on the</span> {r.queue ?? "—"} <span className="text-text-faint">queue</span></span>],
          ...(r.triggered_by ? [["Triggered by", <Mono>{r.triggered_by}</Mono>] as [string, React.ReactNode]] : []),
          ...(r.request_id ? [["Request id", <Mono>{r.request_id}</Mono>] as [string, React.ReactNode]] : []),
          ["Run id", <Mono>{r.id}</Mono>],
        ]} />
        {hasPayload && <Section title="Arguments"><CodeBlock code={JSON.stringify(r.payload, null, 2)} lang="json" maxH="240px" /></Section>}
        {r.error && (
          <Section title="Traceback">
            <CodeBlock code={r.error} lang="text" maxH="320px" />
          </Section>
        )}
      </div>
    </SheetFrame>
  );
}

/* ================= cron helper ================= */

const EXAMPLES = ["*/10 * * * *", "0 * * * *", "30 6 * * 1-5", "0 0 1 * *", "0 9,17 * * *"];
function CronTester({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [e, setE] = useState("30 6 * * 1-5");
  const c = parseCron(e);
  const err = typeof c === "string" ? c : null;
  const runs = typeof c === "string" ? [] : nextRuns(c, new Date(), 6);
  return (
    <Dialog title="Cron helper" icon={<Wand2 size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" icon={<Copy size={14} />} disabled={!!err} onClick={() => copyText(e).then(() => toast.success("Expression copied"))}>Copy</Button><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Expression" htmlFor="cron-e" error={err} hint={err ? undefined : "minute · hour · day of month · month · weekday, in UTC"}>
          <Input id="cron-e" mono autoFocus value={e} onChange={(ev) => setE(ev.target.value)} invalid={!!err} spellCheck={false} />
        </Field>
        <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((x) => <button key={x} type="button" onClick={() => setE(x)} className={cn("rounded-md border px-2 py-0.5 font-mono text-[12px]", x === e ? "border-accent-500 bg-selected text-accent-text" : "border-border text-text-muted hover:bg-hover")}>{x}</button>)}</div>
        {!err && (
          <div className="rounded-xl border border-border bg-sunken/50 p-4">
            <p className="text-[15px] font-medium">{describeCron(e)}</p>
            <p className="mt-3 text-[12px] font-medium uppercase tracking-wide text-text-faint">Next runs</p>
            <ol className="mt-1 flex flex-col gap-1 text-[13px]">{runs.map((d, i) => <li key={i} className="flex justify-between gap-3"><span>{fmtUtc(d)}</span><span className="text-text-faint">{rel(d.toISOString())}</span></li>)}</ol>
          </div>
        )}
      </div>
    </Dialog>
  );
}
