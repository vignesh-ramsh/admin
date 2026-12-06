import { useMemo } from "react";
import { Activity, ArrowLeftRight, ArrowRight, CircleCheck, CircleX, KeyRound, ShieldX, Database, FileCode2, Lock, Pencil, Plus, Puzzle, Rows3, Table2, Trash2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatNumber, initials, plural, relativeTime, NOW } from "../../lib/format";
import { useLocalState } from "../../lib/hooks";
import { ADMINS } from "../../data/db";
import { filesStore, focusStore, isLive, jobsStore, keyState, keysStore, logStore, scheduledStore } from "../../data/admin";
import { PLUGINS, type SchemaFile } from "../../data/schemas";
import { fileKey, useWorkspace } from "../../data/workspace";
import { useTables } from "../data/model";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";

const ago = (min: number) => new Date(NOW.getTime() - min * 60000).toISOString();

const ACTIVITY: { icon: typeof Plus; who: string; what: string; table?: string; at: string; tone: string }[] = [
  { icon: Pencil, who: ADMINS[0], what: "edited 3 rows in", table: "employee", at: ago(4), tone: "text-text-faint" },
  { icon: FileCode2, who: ADMINS[1], what: "applied a schema change to", table: "leave_request", at: ago(38), tone: "text-accent-700 dark:text-accent-300" },
  { icon: ArrowLeftRight, who: ADMINS[2], what: "imported 182 rows into", table: "deal", at: ago(95), tone: "text-success" },
  { icon: Trash2, who: ADMINS[3], what: "moved 2 rows to Trash from", table: "stock_move", at: ago(160), tone: "text-danger" },
  { icon: Plus, who: ADMINS[4], what: "created a patch on", table: "product", at: ago(60 * 26), tone: "text-text-faint" },
  { icon: Lock, who: ADMINS[1], what: "rotated an access key for", table: undefined, at: ago(60 * 49), tone: "text-text-faint" },
];

export function Overview() {
  const { files, openTable, openSchema, go } = useWorkspace();
  const tables = useTables();
  const [drafts] = useLocalState<Record<string, { file: SchemaFile; isNew?: boolean }>>("proto-schema-drafts", {});
  usePageCrumb(null, []);

  const byPlugin = useMemo(() => PLUGINS.map((p) => ({ plugin: p, tables: tables.filter((t) => t.plugin === p), patches: files.filter((f) => f.kind === "patches" && f.plugin === p) })).filter((x) => x.tables.length || x.patches.length), [tables, files]);
  const unmigrated = files.filter((f) => !f.applied);
  const draftKeys = Object.keys(drafts);
  const totalRows = tables.reduce((n, t) => n + (t.applied ? t.count : 0), 0);
  const liveJobs = jobsStore.use().filter((j) => isLive(j.status));
  const log = logStore.use();
  const sched = scheduledStore.use();
  // A schedule whose most recent run failed — not every failure ever logged.
  const lastFailures = sched.map((s) => log.find((r) => r.task_name === s.task_name && r.status !== "running")).filter((r): r is NonNullable<typeof r> => r?.status === "failed");
  const infected = filesStore.use().filter((f) => f.status === "infected");
  const expiring = keysStore.use().filter((k) => keyState(k) === "expiring");
  const problems = lastFailures.length + (infected.length ? 1 : 0);

  const attention = [
    ...unmigrated.map((f) => ({ key: fileKey(f), icon: FileCode2, title: `${f.name} is on disk but not migrated`, detail: `${f.plugin} · ${f.content.fields.length} fields · no table yet`, action: "Review", run: () => openSchema(fileKey(f)) })),
    ...(draftKeys.length ? [{ key: "drafts", icon: Pencil, title: `${plural(draftKeys.length, "schema draft")} waiting in this browser`, detail: draftKeys.map((k) => k.split("/").pop()).join(", "), action: "Open", run: () => openSchema(draftKeys[0]) }] : []),
    ...liveJobs.map((j) => ({ key: j.id, icon: ArrowLeftRight, title: j.status === "Queued" ? `${j.direction} of ${j.table} is queued` : `${j.direction} ${j.direction === "Import" ? "into" : "of"} ${j.table} is ${Math.floor((j.processed / Math.max(1, j.total ?? 0)) * 100)}% done`, detail: j.status === "Queued" ? `${j.format ?? j.import_type ?? ""} · starts when the job ahead of it finishes · by ${j.created_by}` : `${j.import_type ?? j.format ?? ""} · ${formatNumber(j.processed)} of ${formatNumber(j.total ?? 0)} rows · by ${j.created_by}`, action: "View", run: () => { focusStore.set({ kind: "job", id: j.id }); go("data-jobs"); } })),
    ...lastFailures.map((r) => ({ key: r.id, icon: CircleX, tone: "danger" as const, title: `${r.task_name} failed ${relativeTime(r.started_at)}`, detail: r.error?.split("\n").pop() ?? "", action: "Look", run: () => { focusStore.set({ kind: "run", id: r.id }); go("jobs"); } })),
    ...(infected.length ? [{ key: "infected", icon: ShieldX, tone: "danger" as const, title: `${plural(infected.length, "upload")} failed the antivirus scan`, detail: infected.map((f) => f.original_filename).join(", "), action: "Review", run: () => go("files") }] : []),
    ...(expiring.length ? [{ key: "keys", icon: KeyRound, title: `${plural(expiring.length, "access key")} expire${expiring.length === 1 ? "s" : ""} within two weeks`, detail: expiring.map((k) => k.label).join(", "), action: "Rotate", run: () => go("access-keys") }] : []),
  ];

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-4 sm:p-6 lg:p-8">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.015em]">Health</h1>
            <p className="mt-1 text-[13px] text-text-muted">production · acme-hq · {plural(tables.length, "table")}, {formatNumber(totalRows)} rows across {plural(byPlugin.length, "plugin")}</p>
          </div>
          <span className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-[13px] font-medium">
            <span className="relative flex h-2 w-2"><span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-50", problems ? "bg-danger" : "bg-success")} /><span className={cn("relative inline-flex h-2 w-2 rounded-full", problems ? "bg-danger" : "bg-success")} /></span>
            {problems ? `${plural(problems, "problem")} to look at` : "All systems normal"}
          </span>
        </header>

        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Needs attention <span className="font-normal text-text-faint">{attention.length}</span></h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {attention.map((a) => (
              <li key={a.key} className="flex items-center gap-3 px-4 py-3">
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", "tone" in a && a.tone === "danger" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}><a.icon size={15} /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium">{a.title}</p>
                  <p className="truncate text-[12.5px] text-text-faint">{a.detail}</p>
                </div>
                <Button size="sm" variant="secondary" onClick={a.run} icon={<ArrowRight size={13} />}>{a.action}</Button>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[14px] font-semibold">Plugins <span className="font-normal text-text-faint">{byPlugin.length}</span></h2>
            <Button size="sm" variant="ghost" icon={<FileCode2 size={13} />} onClick={() => go("schema")}>Schema Builder</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {byPlugin.map(({ plugin, tables: ts, patches }) => {
              const rows = ts.reduce((n, t) => n + (t.applied ? t.count : 0), 0);
              const pending = ts.filter((t) => !t.applied).length;
              const system = ts.length > 0 && ts.every((t) => t.system);
              return (
                <article key={plugin} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-card">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-selected font-mono text-[12px] font-semibold uppercase text-accent-700 dark:text-accent-300">{plugin.slice(0, 2)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-semibold">{plugin}</p>
                      <p className="text-[12.5px] text-text-faint">{plural(ts.length, "table")}{patches.length ? ` · ${plural(patches.length, "patch", "patches")}` : ""} · {formatNumber(rows)} rows</p>
                    </div>
                    {pending ? <Badge tone="info" dot>{pending} not migrated</Badge> : system ? <Badge><Lock size={10} /> system</Badge> : <span className="flex items-center gap-1 text-[12.5px] text-success"><CircleCheck size={13} /> in sync</span>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ts.map((t) => (
                      <button key={t.table} type="button" onClick={() => (t.applied ? openTable(t.table) : openSchema(fileKey(t.file)))} className={cn("flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12.5px] transition-colors hover:bg-hover max-sm:h-9", t.applied ? "border-border text-text-muted" : "border-dashed border-info/50 text-info")}>
                        {t.child ? <Rows3 size={12} /> : t.system ? <Lock size={11} /> : <Table2 size={12} />}
                        <span className="font-mono">{t.table}</span>
                        {t.applied && <span className="text-text-faint tnum">{formatNumber(t.count)}</span>}
                      </button>
                    ))}
                    {patches.map((p) => (
                      <button key={fileKey(p)} type="button" onClick={() => openSchema(fileKey(p))} className="flex h-7 items-center gap-1.5 rounded-md border border-border px-2 text-[12.5px] text-text-muted hover:bg-hover max-sm:h-9">
                        <Puzzle size={12} /> <span>+{p.content.fields.length} on {p.name}</span>
                      </button>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-[14px] font-semibold">Recent activity</h2>
          <ol className="relative flex flex-col gap-0.5 rounded-xl border border-border bg-surface p-2">
            {ACTIVITY.map((a, i) => (
              <li key={i} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-hover">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-active text-[11px] font-semibold text-text-muted">{initials(a.who)}</span>
                <p className="min-w-0 flex-1 text-[13px]">
                  <span className="font-medium">{a.who}</span> <span className="text-text-muted">{a.what}</span>{" "}
                  {a.table ? <button type="button" onClick={() => openTable(a.table!)} className="font-mono text-[12.5px] text-accent-700 hover:underline dark:text-accent-300">{a.table}</button> : <span className="text-text-muted">the CI pipeline</span>}
                </p>
                <a.icon size={14} className={cn("shrink-0 max-sm:hidden", a.tone)} />
                <span className="w-16 shrink-0 text-right text-[12px] text-text-faint">{relativeTime(a.at)}</span>
              </li>
            ))}
          </ol>
        </section>

        <p className="flex items-center gap-2 pb-4 text-[12px] text-text-faint"><Activity size={12} /> Sample data. Every number on this page comes from the same in-memory workspace the Data Browser and Schema Builder edit. <Database size={12} /></p>
      </div>
    </div>
  );
}
