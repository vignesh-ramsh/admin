import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarClock, CircleCheck, CircleX, Clock, Copy, History, Loader2, Play, RotateCcw, Timer, Wand2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatDateTime, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { copyText, useLocalState } from "../../lib/hooks";
import { CURRENT_USER } from "../../data/db";
import { focusStore, logStore, scheduledStore, uid, type LogRec, type ScheduledRec } from "../../data/admin";
import { usePageCrumb } from "../../shell/crumbs";
import type { Tone } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Field, Input, SearchInput, Select } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";
import { describeCron, fmtDuration, fmtUtc, nextRuns, parseCron } from "./cron";

type Tab = "scheduled" | "log";
const RUN_TONE: Record<LogRec["status"], Tone> = { success: "success", failed: "danger", running: "accent" };
const RUN_LABEL: Record<LogRec["status"], string> = { success: "Succeeded", failed: "Failed", running: "Running" };
const DAY = 86400000;

/** Every task the workers know, scheduled or not, for "Run a task". */
const KNOWN_TASKS = ["admin.rebuild_search_index", "hr.recalculate_balances", "crm.dedupe_customers"];

export function startRun(task: string, queue: string): LogRec {
  const run: LogRec = { id: uid("run"), task_name: task, queue, executor: "lineup", job_type: "Task", queued_by: CURRENT_USER.name, status: "running", error: null, started_at: NOW.toISOString(), finished_at: null, duration_ms: 0 };
  logStore.set((xs) => [run, ...xs]);
  const ms = 1400 + Math.floor(Math.random() * 1800);
  window.setTimeout(() => logStore.set((xs) => xs.map((x) => (x.id === run.id ? { ...x, status: "success", finished_at: new Date(NOW.getTime() + ms).toISOString(), duration_ms: ms } : x))), ms);
  return run;
}

function useRunsByTask() {
  const log = logStore.use();
  return useMemo(() => {
    const m = new Map<string, LogRec[]>();
    for (const r of log) { const a = m.get(r.task_name) ?? []; a.push(r); m.set(r.task_name, a); }
    return m;
  }, [log]);
}

function RunStrip({ runs, n = 12 }: { runs: LogRec[]; n?: number }) {
  const shown = runs.slice(0, n).reverse();
  return (
    <span className="flex items-end gap-[3px]" aria-label={`Last ${shown.length} runs: ${shown.filter((r) => r.status === "failed").length} failed`}>
      {Array.from({ length: n - shown.length }, (_, i) => <span key={`e${i}`} className="h-4 w-[5px] rounded-[2px] bg-sunken" />)}
      {shown.map((r) => <span key={r.id} title={`${RUN_LABEL[r.status]} · ${rel(r.started_at)} · ${fmtDuration(r.duration_ms)}`} className={cn("h-4 w-[5px] rounded-[2px]", r.status === "failed" ? "bg-danger" : r.status === "running" ? "animate-pulse bg-accent-action" : "bg-success/70")} />)}
    </span>
  );
}

export function JobsPage() {
  usePageCrumb(null, []);
  const [tab, setTab] = useLocalState<Tab>("proto-jobs-tab", "scheduled");
  const log = logStore.use();
  const sched = scheduledStore.use();
  const focus = focusStore.use();
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [runDialog, setRunDialog] = useState(false);
  const [tester, setTester] = useState(false);
  useEffect(() => {
    if (focus?.kind === "run") { setTab("log"); setOpenRun(focus.id); focusStore.set(null); }
  }, [focus, setTab]);

  const day = log.filter((r) => NOW.getTime() - new Date(r.started_at).getTime() < DAY);
  const failedDay = day.filter((r) => r.status === "failed");
  const running = log.filter((r) => r.status === "running");
  const next = sched.map((s) => { const c = parseCron(s.cron); return { s, at: typeof c === "string" ? null : nextRuns(c, NOW, 1)[0] }; }).filter((x) => x.at).sort((a, b) => a.at!.getTime() - b.at!.getTime())[0];
  const tiles: { label: string; value: React.ReactNode; sub: React.ReactNode; tone?: Tone; icon: React.ReactNode; onClick?: () => void }[] = [
    { label: "Runs, last 24 h", value: day.length, sub: `${plural(day.filter((r) => r.job_type === "Task").length, "manual run")}`, icon: <History size={15} /> },
    { label: "Failed, last 24 h", value: failedDay.length, sub: failedDay.length ? `Latest: ${failedDay[0].task_name}` : "All green", tone: failedDay.length ? "danger" : "success", icon: failedDay.length ? <CircleX size={15} /> : <CircleCheck size={15} />, onClick: failedDay.length ? () => { setTab("log"); setOpenRun(failedDay[0].id); } : undefined },
    { label: "Running now", value: running.length, sub: running.length ? running.map((r) => r.task_name).join(", ") : "Workers idle", tone: running.length ? "accent" : undefined, icon: <Loader2 size={15} className={running.length ? "animate-spin" : ""} /> },
    { label: "Next up", value: next ? rel(next.at!.toISOString()).replace(/^in /, "") : "—", sub: next?.s.task_name ?? "", icon: <CalendarClock size={15} />, onClick: next ? () => { setTab("scheduled"); setOpenTask(next.s.task_name); } : undefined },
  ];

  return (
    <PageFrame
      title="Jobs"
      description="Scheduled tasks and every run of them, from both relay and lineup workers."
      actions={<><Button variant="ghost" icon={<Wand2 size={15} />} onClick={() => setTester(true)}>Cron helper</Button><Button variant="primary" icon={<Play size={15} />} onClick={() => setRunDialog(true)}>Run a task</Button></>}
      tabs={<div className="-mt-2 border-b border-border"><Tabs value={tab} onChange={setTab} items={[{ value: "scheduled", label: "Scheduled", count: sched.length }, { value: "log", label: "Execution log", count: log.length }]} /></div>}
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => {
          const body = (
            <>
              <span className="flex items-center gap-1.5 text-[12.5px] text-text-muted"><span className={cn(t.tone === "danger" ? "text-danger" : t.tone === "success" ? "text-success" : t.tone === "accent" ? "text-accent-text" : "text-text-faint")}>{t.icon}</span>{t.label}</span>
              <span className={cn("tnum text-[22px] font-semibold leading-tight", t.tone === "danger" && "text-danger")}>{t.value}</span>
              <span className="truncate text-[12px] text-text-faint">{t.sub}</span>
            </>
          );
          return t.onClick
            ? <button key={t.label} type="button" onClick={t.onClick} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface p-3.5 text-left shadow-card transition-colors hover:border-border-strong">{body}</button>
            : <div key={t.label} className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-surface p-3.5 shadow-card">{body}</div>;
        })}
      </div>
      {tab === "scheduled" ? <ScheduledTab onOpen={setOpenTask} active={openTask} /> : <LogTab onOpen={setOpenRun} active={openRun} />}
      {openTask && (() => { const s = sched.find((x) => x.task_name === openTask); return s ? <Sheet label={s.task_name} onClose={() => setOpenTask(null)} width={560}><TaskSheet s={s} onClose={() => setOpenTask(null)} onRun={(id) => { setOpenTask(null); setTab("log"); setOpenRun(id); }} onOpenRun={(id) => { setOpenTask(null); setTab("log"); setOpenRun(id); }} /></Sheet> : null; })()}
      {openRun && (() => { const r = log.find((x) => x.id === openRun); return r ? <Sheet label={r.task_name} onClose={() => setOpenRun(null)} width={620}><RunSheet r={r} onClose={() => setOpenRun(null)} onTask={sched.some((s) => s.task_name === r.task_name) ? () => { setOpenRun(null); setTab("scheduled"); setOpenTask(r.task_name); } : undefined} onRerun={(id) => setOpenRun(id)} /></Sheet> : null; })()}
      {runDialog && <RunTaskDialog onClose={() => setRunDialog(false)} onStarted={(id) => { setRunDialog(false); setTab("log"); setOpenRun(id); }} />}
      {tester && <CronTester onClose={() => setTester(false)} />}
    </PageFrame>
  );
}

/* ================= scheduled ================= */

function ScheduledTab({ onOpen, active }: { onOpen: (t: string) => void; active: string | null }) {
  const toast = useToast();
  const sched = scheduledStore.use();
  const byTask = useRunsByTask();
  const [q, setQ] = useState("");
  const [queue, setQueue] = useState("");
  const queues = [...new Set(sched.map((s) => s.queue))].sort();
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return sched.map((s) => {
      const c = parseCron(s.cron);
      return { ...s, human: describeCron(s.cron), next: typeof c === "string" ? null : nextRuns(c, NOW, 1)[0] ?? null, runs: byTask.get(s.task_name) ?? [] };
    }).filter((s) => (!queue || s.queue === queue) && (!t || `${s.task_name} ${s.description} ${s.human}`.toLowerCase().includes(t)));
  }, [sched, byTask, q, queue]);
  type Row = (typeof rows)[number];
  const failing = rows.filter((s) => s.runs[0]?.status === "failed");
  const runNow = (s: Row) => { startRun(s.task_name, s.queue); toast.success(`${s.task_name} queued`, `On ${s.queue}. Its schedule is unchanged.`); };

  const cols: Col<Row>[] = [
    { key: "task", header: "Task", className: "max-w-[300px]", cell: (s) => <span className="block min-w-0"><span className="block truncate font-mono text-[13px] font-medium">{s.task_name}</span><span className="block truncate text-[12.5px] text-text-faint" title={s.description}>{s.description}</span></span>, sort: (a, b) => a.task_name.localeCompare(b.task_name) },
    { key: "when", header: "Schedule", cell: (s) => <span className="min-w-0"><span className="block truncate">{s.human}</span><span className="block font-mono text-[12px] text-text-faint">{s.cron}</span></span>, hide: "md" },
    { key: "recent", header: "Recent runs", cell: (s) => <RunStrip runs={s.runs} />, hide: "lg" },
    { key: "last", header: "Last run", cell: (s) => s.runs[0] ? <span className="flex flex-col whitespace-nowrap"><Status tone={RUN_TONE[s.runs[0].status]} pulse={s.runs[0].status === "running"}>{s.runs[0].status === "running" ? "Running" : rel(s.runs[0].started_at)}</Status><span className="pl-3.5 text-[12px] text-text-faint">{s.runs[0].status === "running" ? "now" : `${RUN_LABEL[s.runs[0].status].toLowerCase()} in ${fmtDuration(s.runs[0].duration_ms)}`}</span></span> : <span className="text-text-faint">Never</span>, sort: (a, b) => (a.runs[0]?.started_at ?? "").localeCompare(b.runs[0]?.started_at ?? "") },
    { key: "next", header: "Next run", cell: (s) => s.next ? <span className="flex flex-col whitespace-nowrap"><span>{rel(s.next.toISOString())}</span><span className="text-[12px] text-text-faint">{fmtUtc(s.next).replace(/^\w+ /, "")}</span></span> : "—", sort: (a, b) => (a.next?.getTime() ?? 0) - (b.next?.getTime() ?? 0) },
    { key: "act", header: <span className="sr-only">Run</span>, align: "right", className: "w-px", cell: (s) => <Button size="xs" variant="ghost" className="whitespace-nowrap" icon={<Play size={12} />} disabled={s.runs[0]?.status === "running"} onClick={(e) => { e.stopPropagation(); runNow(s); }}>Run now</Button> },
  ];
  return (
    <>
      {failing.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-[13px] text-danger">
          {failing.map((s) => (
            <div key={s.task_name} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CircleX size={15} className="shrink-0" />
              <span className="min-w-0 flex-1"><Mono className="!text-danger">{s.task_name}</Mono> failed on its last run, {rel(s.runs[0].started_at)}. <span className="opacity-80">{s.runs[0].error?.split("\n").pop()}</span></span>
              <Button size="xs" variant="secondary" onClick={() => onOpen(s.task_name)}>Look</Button>
            </div>
          ))}
        </div>
      )}
      <Toolbar right={<span>Times are UTC · schedules are declared in code</span>}>
        <SearchInput value={q} onChange={setQ} placeholder="Task, description, schedule…" className="w-full sm:w-72" />
        <Select value={queue} onChange={(e) => setQueue(e.target.value)} aria-label="Queue" className="!w-auto"><option value="">All queues</option>{queues.map((x) => <option key={x}>{x}</option>)}</Select>
      </Toolbar>
      <DataTable label="Scheduled tasks" rows={rows} cols={cols} rowKey={(s) => s.task_name} onOpen={(s) => onOpen(s.task_name)} active={active} defaultSort={{ key: "next", desc: false }}
        empty={<EmptyState icon={<CalendarClock size={20} />} title="No scheduled tasks match" />}
        card={(s) => <span className="flex flex-col gap-1.5"><span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium">{s.task_name}</span>{s.runs[0] && <Status tone={RUN_TONE[s.runs[0].status]}>{RUN_LABEL[s.runs[0].status]}</Status>}</span><span className="text-[12.5px] text-text-muted">{s.human}</span><span className="flex items-center justify-between gap-2 text-[12px] text-text-faint"><RunStrip runs={s.runs} n={10} /><span>Next {s.next ? rel(s.next.toISOString()) : "—"}</span></span></span>} />
    </>
  );
}

function TaskSheet({ s, onClose, onRun, onOpenRun }: { s: ScheduledRec; onClose: () => void; onRun: (id: string) => void; onOpenRun: (id: string) => void }) {
  const runs = useRunsByTask().get(s.task_name) ?? [];
  const c = parseCron(s.cron);
  const upcoming = typeof c === "string" ? [] : nextRuns(c, NOW, 5);
  const done = runs.filter((r) => r.status !== "running");
  const ok = done.filter((r) => r.status === "success");
  const avg = ok.length ? ok.reduce((a, r) => a + r.duration_ms, 0) / ok.length : 0;
  const max = Math.max(1, ...runs.slice(0, 20).map((r) => r.duration_ms));
  return (
    <SheetFrame title={<span className="font-mono">{s.task_name}</span>} subtitle={s.description} onClose={onClose}
      footer={<><span className="flex-1 text-[12.5px] text-text-faint">Runs on the <strong className="font-medium text-text-muted">{s.queue}</strong> queue</span><Button variant="primary" icon={<Play size={14} />} disabled={runs[0]?.status === "running"} onClick={() => onRun(startRun(s.task_name, s.queue).id)}>Run now</Button></>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <div className="rounded-xl border border-border bg-sunken/50 p-4">
          <p className="text-[15px] font-medium">{describeCron(s.cron)}</p>
          <p className="mt-0.5 font-mono text-[12.5px] text-text-faint">{s.cron}</p>
          <ol className="mt-3 flex flex-col gap-1 text-[13px]">
            {upcoming.map((d, i) => <li key={i} className="flex justify-between gap-3"><span className={i === 0 ? "font-medium" : "text-text-muted"}>{fmtUtc(d)}</span><span className="text-text-faint">{rel(d.toISOString())}</span></li>)}
          </ol>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {[["Success rate", done.length ? `${Math.round((ok.length / done.length) * 100)}%` : "—"], ["Typical run", avg ? fmtDuration(Math.round(avg)) : "—"], ["Runs kept", String(runs.length)]].map(([k, v]) => <div key={k} className="rounded-lg border border-border p-3"><p className="text-[12px] text-text-faint">{k}</p><p className="tnum text-[17px] font-semibold">{v}</p></div>)}
        </div>
        <Section title="Recent runs" description="Bar height is how long each run took.">
          {runs.length ? (
            <>
              <div className="flex h-16 items-end gap-1 rounded-lg border border-border px-2 pb-2 pt-3" aria-hidden>
                {runs.slice(0, 20).reverse().map((r) => <button key={r.id} type="button" title={`${rel(r.started_at)} · ${fmtDuration(r.duration_ms)}`} onClick={() => onOpenRun(r.id)} className={cn("max-w-[18px] flex-1 rounded-sm transition-opacity hover:opacity-70", r.status === "failed" ? "bg-danger" : r.status === "running" ? "animate-pulse bg-accent-action" : "bg-success/60")} style={{ height: `${Math.max(8, (r.duration_ms / max) * 100)}%` }} />)}
              </div>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {runs.slice(0, 8).map((r) => (
                  <li key={r.id}><button type="button" onClick={() => onOpenRun(r.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-hover">
                    <Status tone={RUN_TONE[r.status]} pulse={r.status === "running"}>{RUN_LABEL[r.status]}</Status>
                    <span className="flex-1 text-text-muted">{rel(r.started_at)}{r.queued_by ? ` · by ${r.queued_by}` : ""}</span>
                    <span className="tnum text-text-faint">{r.status === "running" ? "…" : fmtDuration(r.duration_ms)}</span>
                  </button></li>
                ))}
              </ul>
            </>
          ) : <p className="text-[13px] text-text-faint">It hasn't run yet.</p>}
        </Section>
        <p className="flex items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted"><Clock size={13} className="mt-0.5 shrink-0" /> The schedule ships with the code that defines the task, so it can't be edited here. “Run now” queues one extra run and leaves the schedule alone.</p>
      </div>
    </SheetFrame>
  );
}

/* ================= log ================= */

type RunFilter = "all" | "failed" | "running" | "success";
function LogTab({ onOpen, active }: { onOpen: (id: string) => void; active: string | null }) {
  const log = logStore.use();
  const [st, setSt] = useState<RunFilter>("all");
  const [task, setTask] = useState("");
  const [exec, setExec] = useState("");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const tasks = [...new Set(log.map((r) => r.task_name))].sort();
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return log.filter((r) => (st === "all" || r.status === st) && (!task || r.task_name === task) && (!exec || r.executor === exec) && (!type || r.job_type === type) && (!t || `${r.task_name} ${r.queued_by ?? ""} ${r.error ?? ""}`.toLowerCase().includes(t)));
  }, [log, st, task, exec, type, q]);
  const count = (s: RunFilter) => log.filter((r) => r.status === s).length;
  const cols: Col<LogRec>[] = [
    { key: "task", header: "Task", cell: (r) => <span className="min-w-0"><span className="block truncate font-mono text-[13px]">{r.task_name}</span>{r.error && <span className="block truncate text-[12px] text-danger">{r.error.split("\n").pop()}</span>}</span> },
    { key: "status", header: "Status", cell: (r) => <Status tone={RUN_TONE[r.status]} pulse={r.status === "running"}>{RUN_LABEL[r.status]}</Status>, sort: (a, b) => a.status.localeCompare(b.status) },
    { key: "type", header: "Started by", cell: (r) => r.job_type === "Scheduler" ? <span className="flex items-center gap-1.5 text-text-muted"><CalendarClock size={13} /> Schedule</span> : <span className="text-text-muted">{r.queued_by ?? "A task"}</span>, hide: "md" },
    { key: "exec", header: "Worker", cell: (r) => <span className="text-text-muted">{r.executor} · {r.queue}</span>, hide: "xl" },
    { key: "at", header: "Started", cell: (r) => <span className="text-text-muted" title={formatDateTime(r.started_at)}>{rel(r.started_at)}</span>, sort: (a, b) => a.started_at.localeCompare(b.started_at) },
    { key: "dur", header: "Took", align: "right", cell: (r) => <span className="tnum text-text-muted">{r.status === "running" ? <Loader2 size={13} className="ml-auto animate-spin" /> : fmtDuration(r.duration_ms)}</span>, sort: (a, b) => a.duration_ms - b.duration_ms, hide: "md" },
  ];
  return (
    <>
      <Toolbar right={<span className="tnum">{plural(rows.length, "run")}</span>}>
        <SearchInput value={q} onChange={setQ} placeholder="Task, person, error text…" className="w-full sm:w-64" />
        <FilterPills label="Result" value={st} onChange={setSt} items={[{ value: "all", label: "All" }, { value: "failed", label: "Failed", count: count("failed"), tone: "danger" }, { value: "running", label: "Running", count: count("running") }, { value: "success", label: "Succeeded" }]} />
        <Select value={task} onChange={(e) => setTask(e.target.value)} aria-label="Task" className="!w-auto max-w-[220px]"><option value="">All tasks</option>{tasks.map((x) => <option key={x}>{x}</option>)}</Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Started by" className="!w-auto"><option value="">Schedule or manual</option><option value="Scheduler">Schedule</option><option value="Task">Manual / queued</option></Select>
        <Select value={exec} onChange={(e) => setExec(e.target.value)} aria-label="Worker" className="!w-auto"><option value="">Any worker</option><option value="lineup">lineup</option><option value="relay">relay</option></Select>
      </Toolbar>
      <DataTable label="Execution log" rows={rows} cols={cols} rowKey={(r) => r.id} onOpen={(r) => onOpen(r.id)} active={active} defaultSort={{ key: "at", desc: true }}
        rowClassName={(r) => (r.status === "failed" ? "bg-danger-bg/30" : "")}
        empty={<EmptyState icon={<History size={20} />} title="No runs match">Older runs are pruned after the log retention period.</EmptyState>}
        card={(r) => <span className="flex flex-col gap-1"><span className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-[13px]">{r.task_name}</span><Status tone={RUN_TONE[r.status]} pulse={r.status === "running"}>{RUN_LABEL[r.status]}</Status></span><span className="text-[12px] text-text-faint">{rel(r.started_at)} · {r.job_type === "Scheduler" ? "schedule" : r.queued_by} · {fmtDuration(r.duration_ms)}</span>{r.error && <span className="truncate text-[12px] text-danger">{r.error.split("\n").pop()}</span>}</span>} />
    </>
  );
}

function RunSheet({ r, onClose, onTask, onRerun }: { r: LogRec; onClose: () => void; onTask?: () => void; onRerun: (id: string) => void }) {
  const toast = useToast();
  const last = r.error?.split("\n").pop() ?? "";
  const [kind, ...msg] = last.split(": ");
  return (
    <SheetFrame title={<span className="font-mono">{r.task_name}</span>} subtitle={<span className="flex items-center gap-2"><Status tone={RUN_TONE[r.status]} pulse={r.status === "running"}>{RUN_LABEL[r.status]}</Status><span>{rel(r.started_at)}</span></span>} onClose={onClose}
      footer={<>{onTask && <Button variant="ghost" icon={<CalendarClock size={14} />} onClick={onTask}>Schedule</Button>}<span className="flex-1" /><Button variant={r.status === "failed" ? "primary" : "secondary"} icon={<RotateCcw size={14} />} disabled={r.status === "running"} onClick={() => { const n = startRun(r.task_name, r.queue); toast.success("Queued again", r.task_name); onRerun(n.id); }}>Run again</Button></>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {r.status === "failed" && (
          <div className="rounded-xl border border-danger/40 bg-danger-bg p-4">
            <p className="flex items-center gap-2 font-mono text-[12.5px] font-semibold text-danger"><AlertTriangle size={14} /> {kind}</p>
            <p className="mt-1 text-[13.5px] text-danger">{msg.join(": ")}</p>
          </div>
        )}
        {r.status === "running" && <p className="flex items-center gap-2 rounded-lg bg-selected px-3 py-2 text-[13px] text-accent-text"><Loader2 size={14} className="animate-spin" /> Running on a {r.executor} worker…</p>}
        <KV items={[
          ["Started", `${formatDateTime(r.started_at)} UTC`],
          ["Finished", r.finished_at ? `${formatDateTime(r.finished_at)} UTC` : "—"],
          ["Took", r.status === "running" ? "—" : <span className="flex items-center gap-1"><Timer size={13} /> {fmtDuration(r.duration_ms)}</span>],
          ["Started by", r.job_type === "Scheduler" ? "The schedule" : r.queued_by ?? "Another task"],
          ["Worker", <span>{r.executor} <span className="text-text-faint">on the</span> {r.queue} <span className="text-text-faint">queue</span></span>],
          ["Run id", <Mono>{r.id}</Mono>],
        ]} />
        {r.error && (
          <Section title="Traceback">
            <CodeBlock code={r.error} lang="text" maxH="320px" />
          </Section>
        )}
      </div>
    </SheetFrame>
  );
}

/* ================= dialogs ================= */

function RunTaskDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (id: string) => void }) {
  const toast = useToast();
  const sched = scheduledStore.use();
  const all = [...new Set([...sched.map((s) => s.task_name), ...KNOWN_TASKS])].sort();
  const [task, setTask] = useState(all[0]);
  const queue = sched.find((s) => s.task_name === task)?.queue ?? "default";
  const go = () => { const r = startRun(task, queue); toast.success(`${task} queued`); onStarted(r.id); };
  return (
    <Dialog title="Run a task" icon={<Play size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={go} icon={<Play size={14} />}>Queue it</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Task" htmlFor="rt-task"><Select id="rt-task" value={task} onChange={(e) => setTask(e.target.value)}>{all.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <p className="text-[12.5px] text-text-muted">Queues one run on <strong className="font-medium">{queue}</strong> with no arguments. You'll be recorded as the person who queued it.</p>
      </div>
    </Dialog>
  );
}

const EXAMPLES = ["*/10 * * * *", "0 * * * *", "30 6 * * 1-5", "0 0 1 * *", "0 9,17 * * *"];
function CronTester({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [e, setE] = useState("30 6 * * 1-5");
  const c = parseCron(e);
  const err = typeof c === "string" ? c : null;
  const runs = typeof c === "string" ? [] : nextRuns(c, NOW, 6);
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
