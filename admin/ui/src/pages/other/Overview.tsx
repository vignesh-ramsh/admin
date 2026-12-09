import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Activity, CircleCheck, CircleX, Clock, Cpu, Database, FolderOpen, Globe, LayoutDashboard, Loader2, Mail, Puzzle, RefreshCw, Server, ShieldCheck, TriangleAlert, Zap, type LucideIcon } from "lucide-react";
import { health as healthApi } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { HealthCard, HealthMetric, HealthStatus } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatNumber, plural } from "../../lib/format";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { rel } from "../kit";
import { loadError } from "@/api/errors";

/* Health shows two things: the framework's own services, then what each plugin says about itself.
   Both come from one report (admin_health_report, format in docs/health-format.md). This page never
   decides what "healthy" means: each capability reports its own checks and figures, and a capability
   that reports none is listed as such. */

const LEVEL = {
  ok: { label: "Healthy", text: "text-success", bg: "bg-success-bg", dot: "bg-success", icon: CircleCheck },
  warning: { label: "Degraded", text: "text-warning", bg: "bg-warning-bg", dot: "bg-warning", icon: TriangleAlert },
  down: { label: "Down", text: "text-danger", bg: "bg-danger-bg", dot: "bg-danger", icon: CircleX },
} as const;

/** The framework's capabilities by what an administrator calls them. */
const SYSTEM: Record<string, { title: string; icon: LucideIcon }> = {
  pgdb: { title: "PgDB (Database)", icon: Database },
  redix: { title: "Redix (Cache and Locks)", icon: Zap },
  relay: { title: "Relay (API Server)", icon: Server },
  lineup: { title: "Lineup (Background Workers)", icon: Cpu },
  admin: { title: "Admin (Admin Console)", icon: LayoutDashboard },
  gateway: { title: "Gateway (Web Server)", icon: Globe },
};

/** The plugins that ship with ARC, by the same kind of icon the framework's services have. Any other plugin shows
    its own logo file when it has one, else the generic puzzle piece. */
const PLUGIN_ICON: Record<string, LucideIcon> = {
  authn: ShieldCheck,
  filer: FolderOpen,
  mail: Mail,
};

const REFRESH_MS = 30_000;

function StatusPill({ level }: { level: HealthStatus }) {
  const L = LEVEL[level];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium", L.bg, L.text)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", L.dot)} />
      {L.label}
    </span>
  );
}

function metricText(m: HealthMetric): string {
  const v = m.value;
  const text = typeof v === "number" ? formatNumber(v) : v === null || v === undefined ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v);
  return m.unit ? `${text} ${m.unit}` : text;
}

function duration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

export function Overview() {
  usePageCrumb(null, []);
  const query = useQuery({ queryKey: keys.health, queryFn: healthApi.report, staleTime: 0, refetchInterval: REFRESH_MS });
  const report = query.data;

  const issues = report ? report.system.filter((c) => c.status && c.status !== "ok") : [];
  const O = LEVEL[report?.status ?? "ok"];
  const reporting = report ? report.plugins.filter((p) => p.reported).length : 0;

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-4 pb-16 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.015em]">Health</h1>
            <p className="mt-1 text-[13px] text-text-muted">The framework's own services, then what each plugin reports about itself.</p>
          </div>
          <span className="flex items-center gap-2 text-[12.5px] text-text-faint">
            {report && <>Checked {rel(report.checked_at)}</>}
            <Button
              size="sm"
              variant="secondary"
              icon={query.isFetching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Check now
            </Button>
          </span>
        </header>

        {query.isPending ? (
          <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Asking every service…</p>
        ) : query.isError || !report ? (
          <div className="flex items-start gap-3 rounded-2xl border border-danger/40 bg-danger-bg p-4 text-[13px] text-danger">
            <CircleX size={18} className="mt-0.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">The health report could not be loaded.</p>
              <p className="mt-0.5 break-words text-[12.5px]">{loadError(query.error)}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>Try again</Button>
          </div>
        ) : (
          <>
            {/* ---- System ---- */}
            <section aria-labelledby="sys-h" className="overflow-hidden rounded-2xl border border-border bg-surface shadow-card">
              <div className="flex flex-wrap items-center gap-4 border-b border-border p-4 sm:p-5">
                <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-xl", O.bg, O.text)}><O.icon size={22} /></span>
                <div className="min-w-0 flex-1">
                  <h2 id="sys-h" className="text-[16px] font-semibold">
                    {report.status === "ok" ? "All framework services are running" : report.status === "warning" ? `Degraded — ${plural(issues.length, "service")} need${issues.length === 1 ? "s" : ""} a look` : "A framework service is down"}
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-text-faint">
                    {issues.length ? issues.map((c) => SYSTEM[c.capability]?.title ?? c.capability).join(", ") : "Every one answered its check."}
                  </p>
                </div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[12.5px]">
                  {[
                    ["Version", `${report.framework.name} ${report.framework.version}`],
                    ["Plugins", `${report.plugins.length} · ${reporting} report`],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0"><dt className="text-text-faint">{k}</dt><dd className="truncate font-medium">{v}</dd></div>
                  ))}
                </dl>
              </div>
              {report.system.length === 0 ? (
                <p className="p-5 text-[13px] text-text-faint">No framework service reports health.</p>
              ) : (
                <ul className="grid divide-y divide-border md:grid-cols-2 md:divide-y-0 md:[&>li]:border-b md:[&>li]:border-border md:[&>li:nth-child(odd)]:border-r md:[&>li:nth-last-child(-n+2)]:border-b-0">
                  {report.system.map((c) => <SystemRow key={c.capability} card={c} />)}
                </ul>
              )}
            </section>

            {/* ---- Plugins ---- */}
            <section aria-labelledby="plug-h">
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="plug-h" className="text-[15px] font-semibold">Plugins <span className="font-normal text-text-faint">{report.plugins.length} registered</span></h2>
                <p className="text-[12.5px] text-text-faint">Each plugin decides what its card shows.</p>
              </div>
              {report.plugins.length === 0 ? (
                <p className="text-[13px] text-text-faint">No plugins are registered.</p>
              ) : (
                <div className="grid gap-3 lg:grid-cols-2">
                  {report.plugins.map((p) => <PluginCard key={p.capability} card={p} />)}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

/** "| v0.1.0 (main)": the plugin's version and the git branch of its repository, after a name. */
function Release({ card }: { card: HealthCard }) {
  if (!card.version && !card.branch) return null;
  return (
    <span className="flex items-center gap-2 font-mono text-[12px] font-normal text-text-faint" title="Plugin version (git branch of its repository)">
      <span className="text-border-strong">|</span>
      <span>{[card.version && `v${card.version}`, card.branch && `(${card.branch})`].filter(Boolean).join(" ")}</span>
    </span>
  );
}

function SystemRow({ card }: { card: HealthCard }) {
  const meta = SYSTEM[card.capability];
  const I = meta?.icon ?? Activity;
  const level = card.status ?? "ok";
  const detail = card.checks.length ? card.checks : null;
  return (
    <li className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", card.reported ? [LEVEL[level].bg, LEVEL[level].text] : "bg-sunken text-text-muted")} title={card.reported ? LEVEL[level].label : "No checks"}><I size={15} /></span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
          {meta?.title ?? card.capability}
          <Release card={card} />
        </p>
        {card.summary && <p className="mt-0.5 text-[12.5px] text-text-faint">{card.summary}</p>}
        {detail && (
          <ul className="mt-1.5 flex flex-col gap-1">
            {detail.map((c) => (
              <li key={c.label} className="text-[12.5px]">
                <span className="font-medium">{c.label}</span>{" "}
                <span className={cn(c.status === "ok" ? "text-text-faint" : LEVEL[c.status].text)}>{c.detail ? `— ${c.detail}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
        {card.metrics.length > 0 && (
          <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-text-faint">
            {card.metrics.map((m) => <span key={m.label} title={m.hint}>{m.label} <span className="tnum font-medium text-text">{metricText(m)}</span></span>)}
          </p>
        )}
      </div>
      {card.ms !== null && <span className={cn("shrink-0 pt-0.5 text-[12px] tnum", card.ms > 1000 ? "text-warning" : "text-text-faint")} title="How long it took to answer"><Clock size={11} className="mr-1 inline -translate-y-px" />{duration(card.ms)}</span>}
      {card.reported ? <StatusPill level={level} /> : <Badge>No checks</Badge>}
    </li>
  );
}

/** The plugin's own logo, or its initials when it has none (or the picture cannot be shown). */
function PluginLogo({ card }: { card: HealthCard }) {
  const [broken, setBroken] = useState(false);
  if (card.logo !== null && !broken) {
    return (
      <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-sunken">
        <img src={`/api/v1/admin.get_plugin_logo?plugin=${encodeURIComponent(card.plugin)}&v=${card.logo}`} alt="" className="h-full w-full object-contain" onError={() => setBroken(true)} />
      </span>
    );
  }
  // the same tile the framework's services have: green, yellow or red by status, grey when it reports nothing
  const I = PLUGIN_ICON[card.capability] ?? Puzzle;
  const tone = card.status ? [LEVEL[card.status].bg, LEVEL[card.status].text] : "bg-sunken text-text-muted";
  return <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", tone)} title={card.status ? LEVEL[card.status].label : "No checks"}><I size={16} /></span>;
}

function PluginCard({ card }: { card: HealthCard }) {
  const level = card.status;
  return (
    <article className={cn("flex flex-col rounded-xl border bg-surface shadow-card", level === "down" ? "border-danger/40" : "border-border")}>
      <header className="flex items-start gap-3 p-4 pb-3">
        <PluginLogo card={card} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] font-semibold" title={`${card.plugin} (${card.capability})`}>{card.title}</span>
            <Release card={card} />
          </p>
          {card.description && <p className="mt-0.5 truncate text-[12.5px] text-text-muted" title={card.description}>{card.description}</p>}
          <p className="mt-0.5 truncate text-[12.5px] text-text-faint">{card.summary || (card.reported ? "" : "Registered. Doesn't report health.")}</p>
        </div>
        {level ? <StatusPill level={level} /> : <Badge>No checks</Badge>}
      </header>
      {!card.reported ? (
        <div className="mx-4 mb-4 flex items-center gap-2 rounded-lg border border-dashed border-border-strong px-3 py-3 text-[12.5px] text-text-faint">
          <Puzzle size={14} className="shrink-0" /> No health checks declared. The plugin can add a health hook to report its own checks and figures here.
        </div>
      ) : (
        <>
          {card.checks.length > 0 && (
            <ul className="flex flex-col gap-2 px-4 pb-4">
              {card.checks.map((c) => {
                const L = LEVEL[c.status];
                return (
                  <li key={c.label} className="flex items-start gap-2.5 text-[13px]">
                    <L.icon size={15} className={cn("mt-px shrink-0", L.text)} />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{c.label}</span>{" "}
                      {c.detail && <span className={cn(c.status === "ok" ? "text-text-faint" : L.text)}>— {c.detail}</span>}
                    </span>
                    {c.ms !== undefined && <span className="shrink-0 text-[12px] text-text-faint tnum">{duration(c.ms)}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {card.checks.length === 0 && card.metrics.length === 0 && <p className="px-4 pb-4 text-[12.5px] text-text-faint">It answered and has nothing more to report.</p>}
          {card.metrics.length > 0 && (
            <dl className="mt-auto grid gap-px overflow-hidden rounded-b-xl border-t border-border bg-border" style={{ gridTemplateColumns: `repeat(${Math.min(card.metrics.length, 4)}, minmax(0, 1fr))` }}>
              {card.metrics.map((m) => (
                <div key={m.label} className="bg-surface px-4 py-2.5" title={m.hint}>
                  <dt className="truncate text-[12px] text-text-faint">{m.label}</dt>
                  <dd className="tnum truncate text-[15px] font-semibold">{metricText(m)}</dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </article>
  );
}
