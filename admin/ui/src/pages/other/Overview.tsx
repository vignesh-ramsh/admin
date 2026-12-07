import { useMemo, useState } from "react";
import { Activity, Boxes, Braces, CircleCheck, CircleX, Clock, Cpu, Database, HardDrive, Loader2, Puzzle, RefreshCw, Server, ShieldCheck, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatNumber, plural, NOW } from "../../lib/format";
import { isLive, jobsStore, keyState, keysStore, logStore, scheduledStore, sessionState, sessionsStore, storagesStore, usersStore } from "../../data/admin";
import { PLUGINS } from "../../data/schemas";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { CodeBlock } from "../../ui/Code";
import { rel } from "../kit";
import { describeCron, nextRuns, parseCron } from "../system/cron";

/* Health shows two things only: is the framework itself up, and what each
   registered plugin says about itself. The framework owns the first list.
   Each plugin owns its card — it reports its own checks and figures (or
   none), so this page never decides what "healthy" means for a plugin. */

type Level = "ok" | "warning" | "down";
interface Check { label: string; status: Level; detail: string; ms?: number }
interface Metric { label: string; value: string; hint?: string }
interface PluginReport { plugin: string; title: string; version: string; summary: string; checks: Check[]; metrics: Metric[] }

const LEVEL = {
  ok: { label: "Healthy", text: "text-success", bg: "bg-success-bg", dot: "bg-success", icon: CircleCheck },
  warning: { label: "Degraded", text: "text-warning", bg: "bg-warning-bg", dot: "bg-warning", icon: TriangleAlert },
  down: { label: "Down", text: "text-danger", bg: "bg-danger-bg", dot: "bg-danger", icon: CircleX },
} as const;
const worst = (xs: Level[]): Level => (xs.includes("down") ? "down" : xs.includes("warning") ? "warning" : "ok");

const FRAMEWORK = { name: "ARC", version: "2.8.1", started: new Date(NOW.getTime() - (12 * 24 + 4) * 3600000), nodes: 2, env: "production", site: "acme-hq" };

function uptime(from: Date) {
  const h = Math.floor((NOW.getTime() - from.getTime()) / 3600000);
  return h >= 24 ? `${Math.floor(h / 24)} days ${h % 24} h` : `${h} h`;
}

function useSystemChecks(): Check[] {
  const storages = storagesStore.use();
  const jobs = jobsStore.use();
  const sched = scheduledStore.use();
  return useMemo(() => {
    const live = jobs.filter((j) => isLive(j.status)).length;
    const next = sched.map((s) => { const c = parseCron(s.cron); return { s, at: typeof c === "string" ? null : nextRuns(c, NOW, 1)[0] }; }).filter((x) => x.at).sort((a, b) => a.at!.getTime() - b.at!.getTime())[0];
    const unreachable = storages.list.filter((s) => s.kind === "crate");
    const reachable = storages.list.filter((s) => s.kind !== "crate");
    return [
      { label: "Database", status: "ok", detail: "PostgreSQL 16.4 · pool 7 of 20 in use · no replication lag", ms: 2 },
      { label: "API server (relay)", status: "ok", detail: `${FRAMEWORK.nodes} nodes · 38 requests/s · p95 84 ms`, ms: 4 },
      { label: "Background workers (lineup)", status: "ok", detail: `8 workers on ${FRAMEWORK.nodes} nodes · ${live ? `${plural(live, "data job")} in progress` : "idle"} · nothing waiting`, ms: 6 },
      { label: "Scheduler", status: "ok", detail: `${plural(sched.length, "task")} · next: ${next ? `${next.s.task_name} ${rel(next.at!.toISOString())}` : "—"}`, ms: 3 },
      unreachable.length
        ? { label: "File storage", status: "warning", detail: `${reachable.map((s) => s.title).join(", ")} reachable · ${unreachable.map((s) => s.title).join(", ")} timed out (uploads there are off)`, ms: 5003 }
        : { label: "File storage", status: "ok", detail: `${plural(storages.list.length, "storage")} reachable`, ms: 12 },
      { label: "Antivirus", status: "ok", detail: "ClamAV 1.4.1 · signatures updated 3 hours ago", ms: 3 },
    ] as Check[];
  }, [storages, jobs, sched]);
}

const ICONS: Record<string, typeof Database> = { Database, "API server (relay)": Server, "Background workers (lineup)": Cpu, Scheduler: Clock, "File storage": HardDrive, Antivirus: ShieldCheck };

/** What each plugin's health hook returns. A plugin with no hook is listed with nothing to show. */
function usePluginReports(): Record<string, PluginReport | null> {
  const log = logStore.use();
  const sessions = sessionsStore.use();
  const keys = keysStore.use();
  const users = usersStore.use();
  return useMemo(() => {
    const last = (task: string) => log.find((r) => r.task_name === task && r.status !== "running");
    const close = last("payroll.close_month");
    const sync = last("crm.sync_deals");
    const accrue = last("hr.accrue_leave");
    const locked = users.filter((u) => u.status === "Locked").length;
    const payrollNext = (() => { const c = parseCron("0 18 28 * *"); return typeof c === "string" ? null : nextRuns(c, NOW, 1)[0]; })();
    return {
      hr: {
        plugin: "hr", title: "HR", version: "1.6.0", summary: "Employees, departments and leave.",
        checks: [
          { label: "Leave accrual", status: accrue?.status === "failed" ? "down" : "ok", detail: accrue ? `Last ran ${rel(accrue.started_at)} · ${describeCron("0 1 1 * *").replace(/^At/, "at")}` : "Hasn't run yet" },
          { label: "Fiscal year", status: "ok", detail: "FY 2026–27 open, starts 1 April" },
        ],
        metrics: [{ label: "Active employees", value: "231" }, { label: "On leave today", value: "9" }, { label: "Leave requests to approve", value: "14" }],
      },
      crm: {
        plugin: "crm", title: "CRM", version: "2.1.3", summary: "Customers and deals, synced from the CRM webhook.",
        checks: [
          { label: "Deal sync", status: sync?.status === "failed" ? "warning" : "ok", detail: sync ? `${sync.status === "failed" ? "Failed" : "Synced"} ${rel(sync.started_at)} · hourly` : "Never synced" },
          { label: "Webhook buffer", status: "ok", detail: "0 events waiting" },
        ],
        metrics: [{ label: "Open deals", value: "64" }, { label: "Pipeline", value: "₹4.2 Cr" }, { label: "Won this month", value: "11" }],
      },
      inventory: {
        plugin: "inventory", title: "Inventory", version: "1.3.0", summary: "Products, warehouses and stock movements.",
        checks: [
          { label: "Stock levels", status: "warning", detail: "7 products below their reorder level" },
          { label: "Reorder report", status: "ok", detail: "Emailed to warehouses at 09:00 UTC on weekdays" },
        ],
        metrics: [{ label: "Warehouses", value: "6" }, { label: "Moves today", value: "18" }],
      },
      payroll: {
        plugin: "payroll", title: "Payroll", version: "0.9.2", summary: "Monthly payroll close and payslips.",
        checks: [
          { label: "Month close", status: close?.status === "failed" ? "down" : "ok", detail: close?.status === "failed" ? `Failed ${rel(close.started_at)}: ${close.error?.split("\n").pop()?.split(": ").slice(1).join(": ")}` : "November closed" },
          { label: "Tax tables", status: "ok", detail: "FY 2026–27 loaded" },
        ],
        metrics: [{ label: "Next close", value: payrollNext ? rel(payrollNext.toISOString()) : "—", hint: "28th of each month, 18:00 UTC" }, { label: "Payslips this month", value: "0", hint: "Generated when the month closes" }],
      },
      authn: {
        plugin: "authn", title: "Sign-in", version: "built-in", summary: "Users, sessions and access keys.",
        checks: [
          { label: "Session signing key", status: "ok", detail: "Set · rotated 42 days ago" },
          { label: "Locked accounts", status: locked > 5 ? "warning" : "ok", detail: locked ? `${plural(locked, "account")} locked after failed sign-ins` : "None" },
        ],
        metrics: [
          { label: "Active sessions", value: formatNumber(sessions.filter((s) => sessionState(s) === "active").length) },
          { label: "Access keys in use", value: formatNumber(keys.filter((k) => keyState(k) === "active" || keyState(k) === "expiring").length) },
        ],
      },
      filer: null,
    } satisfies Record<string, PluginReport | null>;
  }, [log, sessions, keys, users]);
}

function StatusPill({ level, children }: { level: Level; children?: React.ReactNode }) {
  const L = LEVEL[level];
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium", L.bg, L.text)}><span className={cn("h-1.5 w-1.5 rounded-full", L.dot)} />{children ?? L.label}</span>;
}

export function Overview() {
  usePageCrumb(null, []);
  const system = useSystemChecks();
  const reports = usePluginReports();
  const [checkedAt, setCheckedAt] = useState(() => new Date(NOW.getTime() - 30000));
  const [checking, setChecking] = useState(false);
  const overall = worst(system.map((c) => c.status));
  const issues = system.filter((c) => c.status !== "ok");
  const O = LEVEL[overall];
  const pluginLevel = (r: PluginReport | null) => (r ? worst(r.checks.map((c) => c.status)) : null);
  const checkNow = () => { setChecking(true); window.setTimeout(() => { setChecking(false); setCheckedAt(new Date(NOW.getTime())); }, 900); };

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-4 pb-16 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.015em]">Health</h1>
            <p className="mt-1 text-[13px] text-text-muted">The framework's own services, then what each registered plugin reports about itself.</p>
          </div>
          <span className="flex items-center gap-2 text-[12.5px] text-text-faint">
            Checked {rel(checkedAt.toISOString())}
            <Button size="sm" variant="secondary" icon={checking ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} disabled={checking} onClick={checkNow}>Check now</Button>
          </span>
        </header>

        {/* ---- System ---- */}
        <section aria-labelledby="sys-h" className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
          <div className="flex flex-wrap items-center gap-4 border-b border-border p-4 sm:p-5">
            <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", O.bg, O.text)}><O.icon size={22} /></span>
            <div className="min-w-0 flex-1">
              <h2 id="sys-h" className="text-[16px] font-semibold">{overall === "ok" ? "All systems operational" : overall === "warning" ? `Degraded — ${plural(issues.length, "service")} need${issues.length === 1 ? "s" : ""} a look` : "Outage"}</h2>
              <p className="mt-0.5 text-[12.5px] text-text-faint">{overall === "ok" ? "Every framework service answered its check." : issues.map((c) => c.label).join(", ")}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12.5px] sm:grid-cols-4">
              {[["Version", `${FRAMEWORK.name} ${FRAMEWORK.version}`], ["Environment", `${FRAMEWORK.env} · ${FRAMEWORK.site}`], ["Uptime", uptime(FRAMEWORK.started)], ["Nodes", String(FRAMEWORK.nodes)]].map(([k, v]) => (
                <div key={k} className="min-w-0"><dt className="text-text-faint">{k}</dt><dd className="truncate font-medium">{v}</dd></div>
              ))}
            </dl>
          </div>
          <ul className="grid divide-y divide-border md:grid-cols-2 md:divide-y-0 md:[&>li]:border-b md:[&>li]:border-border md:[&>li:nth-child(odd)]:border-r md:[&>li:nth-last-child(-n+2)]:border-b-0">
            {system.map((c) => {
              const I = ICONS[c.label] ?? Activity;
              return (
                <li key={c.label} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-muted"><I size={15} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">{c.label}<StatusPill level={c.status} /></p>
                    <p className="mt-0.5 text-[12.5px] text-text-faint">{c.detail}</p>
                  </div>
                  {c.ms !== undefined && <span className={cn("shrink-0 pt-0.5 text-[12px] tnum", c.ms > 1000 ? "text-warning" : "text-text-faint")}>{c.ms > 1000 ? `${(c.ms / 1000).toFixed(1)} s` : `${c.ms} ms`}</span>}
                </li>
              );
            })}
          </ul>
        </section>

        {/* ---- Plugins ---- */}
        <section aria-labelledby="plug-h">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="plug-h" className="text-[15px] font-semibold">Plugins <span className="font-normal text-text-faint">{PLUGINS.length} registered</span></h2>
            <p className="text-[12.5px] text-text-faint">Each plugin decides what its card shows.</p>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {PLUGINS.map((p) => <PluginCard key={p} plugin={p} report={reports[p] ?? null} level={pluginLevel(reports[p] ?? null)} />)}
          </div>
        </section>
      </div>
    </div>
  );
}

function PluginCard({ plugin, report, level }: { plugin: string; report: PluginReport | null; level: Level | null }) {
  const [raw, setRaw] = useState(false);
  return (
    <article className={cn("flex flex-col rounded-xl border bg-surface shadow-card", level === "down" ? "border-danger/40" : "border-border")}>
      <header className="flex items-start gap-3 p-4 pb-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-selected font-mono text-[12px] font-semibold uppercase text-accent-700 dark:text-accent-300">{plugin.slice(0, 2)}</span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold">{report?.title ?? plugin}</span><span className="font-mono text-[12px] text-text-faint">{plugin}{report ? ` · ${report.version}` : ""}</span></p>
          <p className="mt-0.5 truncate text-[12.5px] text-text-faint">{report?.summary ?? "Registered. Doesn't report health."}</p>
        </div>
        {level ? <StatusPill level={level} /> : <Badge>No checks</Badge>}
        {report && <IconButton size="xs" label={raw ? "Show card" : "Show the report as JSON"} icon={raw ? <Boxes size={14} /> : <Braces size={14} />} onClick={() => setRaw((v) => !v)} />}
      </header>
      {!report ? (
        <div className="mx-4 mb-4 flex items-center gap-2 rounded-lg border border-dashed border-border-strong px-3 py-3 text-[12.5px] text-text-faint">
          <Puzzle size={14} className="shrink-0" /> No health checks declared. The plugin can add a health hook to report its own checks and figures here.
        </div>
      ) : raw ? (
        <div className="px-4 pb-4"><CodeBlock code={JSON.stringify({ status: level, checks: report.checks, metrics: report.metrics }, null, 2)} maxH="260px" /></div>
      ) : (
        <>
          <ul className="flex flex-col gap-2 px-4 pb-4">
            {report.checks.map((c) => {
              const L = LEVEL[c.status];
              return (
                <li key={c.label} className="flex items-start gap-2.5 text-[13px]">
                  <L.icon size={15} className={cn("mt-px shrink-0", L.text)} />
                  <span className="min-w-0"><span className="font-medium">{c.label}</span> <span className={cn(c.status === "ok" ? "text-text-faint" : L.text)}>— {c.detail}</span></span>
                </li>
              );
            })}
          </ul>
          {report.metrics.length > 0 && (
            <dl className="mt-auto grid gap-px overflow-hidden rounded-b-xl border-t border-border bg-border" style={{ gridTemplateColumns: `repeat(${report.metrics.length}, minmax(0, 1fr))` }}>
              {report.metrics.map((m) => (
                <div key={m.label} className="bg-surface px-4 py-2.5" title={m.hint}>
                  <dt className="truncate text-[12px] text-text-faint">{m.label}</dt>
                  <dd className="tnum text-[15px] font-semibold">{m.value}</dd>
                </div>
              ))}
            </dl>
          )}
          
        </>
      )}
    </article>
  );
}

