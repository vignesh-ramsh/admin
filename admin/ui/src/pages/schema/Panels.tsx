import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, CircleAlert, CircleDot, Database, FileCode2, KeyRound, Link2, Loader2, Minus, Pencil, Plus, Rows3, Sparkles, Terminal, Trash2, X } from "lucide-react";
import type { SchemaField, SchemaIndex } from "@/api/types";
import { cn } from "../../lib/cn";
import { typeSummary } from "../../lib/fieldTypes";
import { plural } from "../../lib/format";
import { tableName, type SchemaFile } from "../../data/schemaFiles";
import { keys } from "@/api/query";
import { schemaFiles as schemaApi } from "@/api/endpoints";
import type { MigrationOp, SchemaImpact } from "@/api/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { describeImpact } from "./impact";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, Input } from "../../ui/Inputs";
import { Popover } from "../../ui/Popover";
import { Dialog } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { TypeTile } from "./FieldList";
import { lineDiff, toDisk, type Issue } from "./logic";
import { actionError } from "@/api/errors";

/* ================= Indexes & constraints ================= */

function FieldChips({ value, options, onChange }: { value: string[]; options: SchemaField[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const left = options.filter((f) => !value.includes(f.name) && f.type !== "TABLE");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((v, i) => (
        <span key={v} className="flex h-7 items-center gap-1 rounded-md border border-border bg-sunken pl-2 pr-0.5 font-mono text-[12.5px] max-sm:h-9">
          <span className="text-text-faint">{i + 1}.</span>
          {v}
          <IconButton size="xs" label={`Remove ${v}`} icon={<X size={11} />} onClick={() => onChange(value.filter((x) => x !== v))} />
        </span>
      ))}
      <button ref={btn} type="button" onClick={() => setOpen(true)} className="flex h-7 items-center gap-1 rounded-md border border-dashed border-border-strong px-2 text-[12.5px] text-text-muted hover:bg-hover max-sm:h-9">
        <Plus size={12} /> Field
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} width={240} title="Add a field" className="p-1">
        {left.map((f) => (
          <button key={f.name} type="button" onClick={() => { onChange([...value, f.name]); setOpen(false); }} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5">
            <TypeTile type={f.type} size="sm" />
            <span className="font-mono text-[12.5px]">{f.name}</span>
          </button>
        ))}
        {!left.length && <p className="px-2 py-2 text-[13px] text-text-faint">Every field is already in it.</p>}
      </Popover>
    </div>
  );
}

function GroupList({ title, hint, prefix, table, items, fields, onChange, issues }: { title: string; hint: string; prefix: string; table: string; items: SchemaIndex[]; fields: SchemaField[]; onChange: (v: SchemaIndex[]) => void; issues: Issue[] }) {
  const auto = (fs: string[]) => `${prefix}_${table}_${fs.join("_")}`.slice(0, 63);
  return (
    <section>
      <div className="mb-2 flex items-end justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold">{title}</h3>
          <p className="text-[12.5px] text-text-faint">{hint}</p>
        </div>
        <Button size="xs" icon={<Plus size={13} />} onClick={() => onChange([...items, { key: "", fields: [] }])}>Add</Button>
      </div>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong px-3 py-4 text-center text-[13px] text-text-faint">None yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((it, i) => {
            const isAuto = !it.key || it.key === auto(it.fields.slice(0, -1)) || it.key === auto(it.fields);
            const err = issues.find((x) => x.area === "indexes" && (x.message.startsWith(it.key + ":") || (it.key && x.message.includes(`“${it.key}”`))));
            return (
              <li key={i} className={cn("flex flex-col gap-2 rounded-lg border bg-surface p-3", err ? "border-danger/50" : "border-border")}>
                <div className="flex items-center gap-2">
                  <Input mono value={it.key} placeholder={auto(it.fields) || `${prefix}_name`} onChange={(e) => onChange(items.map((x, k) => (k === i ? { ...x, key: e.target.value.replace(/[^a-z0-9_]/g, "") } : x)))} className="flex-1" aria-label="Name" />
                  {isAuto && it.fields.length > 0 && it.key !== auto(it.fields) && (
                    <Button size="xs" variant="ghost" icon={<Sparkles size={12} />} onClick={() => onChange(items.map((x, k) => (k === i ? { ...x, key: auto(x.fields) } : x)))}>Name it</Button>
                  )}
                  <IconButton label="Remove" icon={<Trash2 size={14} />} onClick={() => onChange(items.filter((_, k) => k !== i))} />
                </div>
                <FieldChips value={it.fields} options={fields} onChange={(fs) => onChange(items.map((x, k) => (k === i ? { ...x, fields: fs, key: !x.key || x.key === auto(x.fields) ? auto(fs) : x.key } : x)))} />
                {err && <p className="text-[12.5px] text-danger">{err.message}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function IndexesPanel({ file, fields, onChange, issues }: { file: SchemaFile; fields: SchemaField[]; onChange: (patch: Partial<SchemaFile["content"]>) => void; issues: Issue[] }) {
  const table = tableName(file);
  const uniques = fields.filter((f) => f.unique);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 sm:p-6">
      <p className="flex flex-wrap items-center gap-1.5 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">
        <KeyRound size={13} className="text-text-faint" /> Already indexed by their own Unique switch:
        {uniques.length ? uniques.map((f) => <code key={f.id} className="rounded bg-active px-1 font-mono">{f.name}</code>) : <span className="text-text-faint">none</span>}
      </p>
      <GroupList title="Indexes" hint="Speed up filters and sorts that use these columns together, in this order." prefix="idx" table={table} items={file.content.index ?? []} fields={fields} onChange={(v) => onChange({ index: v })} issues={issues} />
      {file.kind === "schemas" && (
        <GroupList title="Unique together" hint="A natural key that spans columns, like one leave request per employee per start date." prefix="uniq" table={table} items={file.content.unique_together ?? []} fields={fields} onChange={(v) => onChange({ unique_together: v })} issues={issues} />
      )}
    </div>
  );
}

/* ================= Relations diagram ================= */

export function RelationsPanel({ file, fields, files, onOpen }: { file: SchemaFile; fields: SchemaField[]; files: SchemaFile[]; onOpen: (stem: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; tone: "out" | "in" }[]>([]);
  const outbound = useMemo(() => fields.filter((f) => f.type === "REFERENCE" || f.type === "TABLE"), [fields]);
  const inbound = useMemo(() => files.filter((x) => x.kind === "schemas" && x.name !== file.name).flatMap((x) => x.content.fields.filter((f) => f.target === file.name).map((f) => ({ file: x, field: f }))), [files, file.name]);
  const targets = [...new Set(outbound.map((f) => f.target).filter(Boolean))] as string[];

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const draw = () => {
      if (el.clientWidth < 720) return setPaths((prev) => (prev.length ? [] : prev));
      const b = el.getBoundingClientRect();
      const pt = (q: string, side: "l" | "r") => {
        const n = el.querySelector(q);
        if (!n) return null;
        const r = n.getBoundingClientRect();
        return { x: (side === "l" ? r.left : r.right) - b.left, y: r.top + r.height / 2 - b.top };
      };
      const curve = (a: { x: number; y: number }, z: { x: number; y: number }) => {
        const dx = Math.max(40, (z.x - a.x) / 2);
        return `M${a.x},${a.y} C${a.x + dx},${a.y} ${z.x - dx},${z.y} ${z.x},${z.y}`;
      };
      const out: { d: string; tone: "out" | "in" }[] = [];
      for (const f of outbound) {
        const a = pt(`[data-anchor="f-${f.id}"]`, "r");
        const z = pt(`[data-anchor="t-${f.target}"]`, "l");
        if (a && z) out.push({ d: curve(a, z), tone: "out" });
      }
      inbound.forEach((_x, i) => {
        const a = pt(`[data-anchor="in-${i}"]`, "r");
        const z = pt(`[data-anchor="me"]`, "l");
        if (a && z) out.push({ d: curve(a, z), tone: "in" });
      });
      setPaths((prev) => (JSON.stringify(prev) === JSON.stringify(out) ? prev : out));
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [outbound, inbound]);

  const card = "rounded-xl border border-border bg-surface shadow-card";
  return (
    <div className="scrollbar-thin h-full overflow-auto p-4 sm:p-6">
      <div ref={box} className="relative mx-auto grid max-w-5xl grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,1fr)] md:gap-12">
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          {paths.map((p, i) => (
            <path key={i} d={p.d} fill="none" strokeWidth={1.5} stroke={p.tone === "out" ? "var(--accent-action)" : "var(--border-strong)"} strokeDasharray={p.tone === "in" ? "4 4" : undefined} />
          ))}
        </svg>
        <div className="flex flex-col gap-2">
          <p className="text-[12.5px] font-medium text-text-faint">Referenced by · {inbound.length}</p>
          {inbound.length === 0 && <p className="rounded-lg border border-dashed border-border-strong p-3 text-[13px] text-text-faint">Nothing points at {file.name}.</p>}
          {inbound.map((x, i) => (
            <button key={`${x.file.name}.${x.field.name}`} data-anchor={`in-${i}`} type="button" onClick={() => onOpen(x.file.name)} className={cn(card, "relative flex items-center gap-2 px-3 py-2 text-left hover:border-accent-400")}>
              <Database size={14} className="shrink-0 text-text-faint" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{x.file.name}</span>
                <span className="block truncate font-mono text-[12px] text-text-faint">.{x.field.name}{x.field.type === "TABLE" ? " (child)" : ""}</span>
              </span>
              <ArrowRight size={13} className="shrink-0 text-text-faint md:hidden" />
            </button>
          ))}
        </div>

        <div data-anchor="me" className={cn(card, "relative z-10 overflow-hidden border-accent-500/60")}>
          <div className="flex items-center gap-2 border-b border-border bg-selected px-3 py-2.5">
            <FileCode2 size={15} className="text-accent-700 dark:text-accent-300" />
            <span className="text-[14px] font-semibold">{file.name}</span>
            <span className="ml-auto font-mono text-[12px] text-text-faint">{tableName(file)}</span>
          </div>
          <ul className="py-1">
            {fields.map((f) => {
              const rel = f.type === "REFERENCE" || f.type === "TABLE";
              return (
                <li key={f.id} data-anchor={`f-${f.id}`} className={cn("flex items-center gap-2 px-3 py-1 text-[12.5px]", rel ? "font-medium text-text" : "text-text-muted")}>
                  {f.unique ? <KeyRound size={12} className="shrink-0 text-warning" /> : rel ? <Link2 size={12} className="shrink-0 text-accent-700 dark:text-accent-300" /> : <CircleDot size={10} className="shrink-0 text-text-faint/60" />}
                  <span className="min-w-0 flex-1 truncate font-mono">{f.name || "unnamed"}</span>
                  <span className="truncate text-[12px] text-text-faint">{rel ? typeSummary(f).replace(/^.* → /, "→ ") : typeSummary(f)}</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-[12.5px] font-medium text-text-faint">Points to · {targets.length}</p>
          {targets.length === 0 && <p className="rounded-lg border border-dashed border-border-strong p-3 text-[13px] text-text-faint">No Reference or Child table fields.</p>}
          {targets.map((t) => {
            const tf = files.find((x) => x.kind === "schemas" && x.name === t);
            const via = outbound.filter((f) => f.target === t);
            return (
              <button key={t} data-anchor={`t-${t}`} type="button" onClick={() => onOpen(t)} className={cn(card, "flex items-center gap-2 px-3 py-2 text-left hover:border-accent-400")}>
                {tf?.content.child ? <Rows3 size={14} className="shrink-0 text-text-faint" /> : <Database size={14} className="shrink-0 text-text-faint" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold">{t}</span>
                  <span className="block truncate text-[12px] text-text-faint">via {via.map((f) => f.name).join(", ")} · {tf?.plugin}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ================= JSON / diff ================= */

export function JsonPanel({ file, saved }: { file: SchemaFile; saved: SchemaFile | null }) {
  const [mode, setMode] = useState<"file" | "diff">(saved ? "diff" : "file");
  const now = JSON.stringify(toDisk(file), null, 2);
  const then = saved ? JSON.stringify(toDisk(saved), null, 2) : "";
  const diff = useMemo(() => (saved ? lineDiff(then, now) : []), [then, now, saved]);
  const changed = diff.some((l) => l.t === "+" || l.t === "-");
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs size="sm" value={mode} onChange={setMode} items={[{ value: "file", label: `${file.name}.json` }, ...(saved ? [{ value: "diff" as const, label: "Changes vs disk", count: diff.filter((l) => l.t === "+" || l.t === "-").length }] : [])]} />
        <span className="ml-auto font-mono text-[12px] text-text-faint">{file.plugin}/{file.kind}/{file.name}.json</span>
      </div>
      {mode === "file" || !saved ? (
        <CodeBlock code={now} />
      ) : !changed ? (
        <p className="flex items-center gap-2 rounded-lg border border-border bg-sunken px-3 py-6 text-[13px] text-text-muted"><Check size={14} className="text-success" /> No changes. The draft matches the file on disk.</p>
      ) : (
        <DiffView lines={diff} />
      )}
    </div>
  );
}

export function DiffView({ lines }: { lines: ReturnType<typeof lineDiff> }) {
  return (
    <div className="scrollbar-thin overflow-auto rounded-lg border border-border bg-sunken font-mono text-[12.5px] leading-[1.6]">
      {lines.map((l, i) =>
        l.t === "…" ? (
          <div key={i} className="border-y border-border bg-active px-3 text-[11.5px] text-text-faint">⋯</div>
        ) : (
          <div key={i} className={cn("flex whitespace-pre px-3", l.t === "+" && "bg-success-bg text-success", l.t === "-" && "bg-danger-bg text-danger")}>
            <span className="w-4 shrink-0 select-none opacity-70">{l.t === " " ? "" : l.t}</span>
            <span>{l.s}</span>
          </div>
        ),
      )}
    </div>
  );
}

/* ================= Review & apply ================= */

const OP_ICON: Record<string, typeof Plus> = {
  create_table: Database, add_column: Plus, drop_column: Minus, drop_table: Minus, rename_column: Pencil, rename_table: Pencil, alter_type: Pencil,
  set_not_null: CircleAlert, drop_not_null: CircleDot, add_unique: KeyRound, drop_unique: KeyRound, add_unique_together: KeyRound, drop_unique_together: KeyRound,
  set_default: CircleDot, drop_default: CircleDot, add_foreign_key: Link2, drop_foreign_key: Link2, create_index: Plus, drop_index: Minus,
};

type Phase = "review" | "running" | "done";
const STEPS = ["Write the schema file", "Migrate the database", "Reload the schema"];
const errorText = actionError;

export function ReviewDialog({ file, saved, issues, onClose, onApplied, onBrowse }: {
  file: SchemaFile;
  saved: SchemaFile | null;
  issues: Issue[];
  onClose: () => void;
  onApplied: (changedDatabase: boolean) => void;
  onBrowse: () => void;
}) {
  const table = tableName(file);
  const qc = useQueryClient();
  const content = useMemo(() => toDisk(file), [file]);
  const [tab, setTab] = useState<"ops" | "diff" | "cli">("ops");
  const [phase, setPhase] = useState<Phase>("review");
  const [step, setStep] = useState(0);
  const [failure, setFailure] = useState<string | null>(null);
  // Ticked to begin with: the typed table name below is the confirmation that counts.
  const [backup, setBackup] = useState(true);
  const [typed, setTyped] = useState("");
  const [result, setResult] = useState<{ ops: number; applied: boolean } | null>(null);

  // What the migration would do, asked of the server about this draft (nothing is written yet).
  const planQuery = useQuery({
    queryKey: ["schema-plan-preview", file.plugin, file.kind, file.name, JSON.stringify(content)],
    queryFn: () => schemaApi.previewPlan(file.plugin, file.name, file.kind, content),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  // What the rows already in the table say about this exact draft.
  const patchRemoved = file.kind === "patches" ? (saved?.content.fields ?? []).filter((f) => !file.content.fields.some((x) => x.id === f.id)).map((f) => f.id) : undefined;
  const impactQuery = useQuery({
    queryKey: [...keys.impact(table, JSON.stringify(content)), "review"],
    queryFn: () => schemaApi.impact(table, content, patchRemoved),
    enabled: !!saved?.applied,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const impact: SchemaImpact | undefined = impactQuery.data;
  const impactLoading = impactQuery.isPending && impactQuery.fetchStatus !== "idle";
  const ops: MigrationOp[] = (planQuery.data?.ops ?? []).filter((o) => !o.maintenance);
  const destructive = ops.filter((o) => o.destructive);
  const lines = useMemo(() => describeImpact(impact, file.content.fields, saved?.content.fields ?? []), [impact, file.content.fields, saved]);
  const failing = lines.filter((l) => l.risk === "fails");
  const errors = issues.filter((x) => x.level === "error");
  const refused = planQuery.isError ? errorText(planQuery.error) : impactQuery.isError ? errorText(impactQuery.error) : null;
  const waiting = planQuery.isPending || impactLoading;
  // Something on the Operations tab still wants the reader: a problem, or the confirmation not finished. Shown as a dot
  // on that tab while another tab is open, so a trip to File diff or CLI does not hide it.
  const needsAttention = errors.length > 0 || !!refused || failing.length > 0 || (destructive.length > 0 && (!backup || typed !== table));
  const blocked = errors.length > 0 || !!refused || waiting || failing.length > 0 || (destructive.length > 0 && (!backup || typed !== table));
  const diff = useMemo(() => lineDiff(saved ? JSON.stringify(toDisk(saved), null, 2) : "", JSON.stringify(content, null, 2)), [content, saved]);
  const cmd = `arc pgdb migrate -p ${file.plugin} -t ${table}`;

  const run = async () => {
    setPhase("running");
    setFailure(null);
    setStep(0);
    try {
      await (file.kind === "patches" ? schemaApi.savePatch : schemaApi.saveSchema)(file.plugin, file.name, content);
      setStep(1);
      const applied = await (file.kind === "patches" ? schemaApi.applyPatch : schemaApi.applySchema)(file.plugin, file.name, true);
      setStep(3);
      setResult({ ops: applied.ops.filter((o) => !o.maintenance).length, applied: applied.applied });
      void qc.invalidateQueries({ queryKey: ["table-meta"] });
      void qc.invalidateQueries({ queryKey: ["table-schema", table] });
      setPhase("done");
      onApplied(applied.applied);
    } catch (e) {
      setFailure(errorText(e));
      setPhase("review");
      void qc.invalidateQueries({ queryKey: ["schema-workspace"] });
    }
  };

  if (phase !== "review") {
    return (
      <Dialog title={phase === "done" ? `${file.name} is saved` : `Applying to ${table}…`} onClose={phase === "done" ? onClose : () => {}} size="sm" icon={phase === "done" ? <Check size={16} className="text-success" /> : <Loader2 size={16} className="animate-spin" />}
        footer={phase === "done" ? <><Button variant="ghost" onClick={onClose}>Keep editing</Button><Button variant="primary" icon={<Database size={14} />} onClick={onBrowse}>Browse {table}</Button></> : undefined}>
        <ol className="flex flex-col gap-2.5">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-2.5 text-[13px]">
              {step > i ? <Check size={15} className="text-success" /> : step === i ? <Loader2 size={15} className="animate-spin text-accent-700 dark:text-accent-300" /> : <span className="h-[15px] w-[15px] rounded-full border border-border-strong" />}
              <span className={step > i ? "text-text" : "text-text-muted"}>{s}</span>
            </li>
          ))}
        </ol>
        {phase === "done" && result && <p className="mt-4 text-[13px] text-text-muted">{result.applied ? `${plural(result.ops, "operation")} applied. The Data Browser already shows the new shape.` : "The file is written. The database already matched it, so nothing needed migrating."}</p>}
      </Dialog>
    );
  }

  return (
    <Dialog
      title={`Review changes to ${table}`}
      description={`${file.plugin} · ${file.kind === "patches" ? "patch" : "schema"}${impact?.applied ? ` · ${plural(impact.row_count, "row")} in the table` : ""}`}
      icon={<FileCode2 size={16} />}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <span className="mr-auto text-[12.5px] text-text-faint">
            {errors.length ? <span className="text-danger">Fix {plural(errors.length, "problem")} first</span>
              : refused ? <span className="text-danger">The server refused this draft</span>
              : waiting ? "Checking against the database…"
              : failing.length ? <span className="text-warning">{failing.length === 1 ? "1 change" : `${failing.length} changes`} would fail on the current rows — fix {failing.length === 1 ? "it" : "them"} first</span>
              : ops.length ? plural(ops.length, "database operation") : "File-only change"}
          </span>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={destructive.length ? "danger" : "primary"} disabled={blocked} onClick={() => void run()} icon={<ArrowRight size={14} />}>{destructive.length ? "Apply destructive changes" : "Save and apply"}</Button>
        </>
      }
    >
      {failure && <p role="alert" className="mb-3 flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger"><CircleAlert size={14} className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{failure}</span></p>}
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[
          ["Operations", planQuery.isPending ? "…" : ops.length, "text-text"],
          ["Destructive", planQuery.isPending ? "…" : destructive.length, destructive.length ? "text-danger" : "text-text-faint"],
          ["Will fail on current data", waiting ? "…" : failing.length, failing.length ? "text-warning" : "text-text-faint"],
        ].map(([l, n, c]) => (
          <div key={l as string} className="rounded-lg border border-border px-3 py-2">
            <p className="text-[12px] text-text-faint">{l}</p>
            <p className={cn("text-[20px] font-semibold tnum", c as string)}>{n}</p>
          </div>
        ))}
      </div>
      <Tabs className="-mx-1 mb-3" value={tab} onChange={setTab} items={[{ value: "ops", label: <span className="flex items-center gap-1.5">Operations{tab !== "ops" && needsAttention && <span role="img" aria-label="Needs your attention" title="Needs your attention here" className="h-2 w-2 rounded-full bg-danger" />}</span> }, { value: "diff", label: "File diff" }, { value: "cli", label: "CLI" }]} />
      {tab === "ops" && (
        <div className="flex flex-col gap-3">
          {(errors.length > 0 || refused) && (
            <ul className="flex flex-col gap-1 rounded-lg bg-danger-bg px-3 py-2">
              {errors.map((e, i) => <li key={i} className="flex items-start gap-1.5 text-[12.5px] text-danger"><CircleAlert size={13} className="mt-0.5 shrink-0" />{e.message}</li>)}
              {refused && <li className="flex items-start gap-1.5 text-[12.5px] text-danger"><CircleAlert size={13} className="mt-0.5 shrink-0" /><span className="[overflow-wrap:anywhere]">{refused}</span></li>}
            </ul>
          )}
          {planQuery.isPending ? (
            <p className="flex items-center gap-2 px-1 py-3 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Planning against the live database…</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {ops.map((o, i) => {
                const I = OP_ICON[o.kind] ?? CircleDot;
                return (
                  <li key={i} className="flex items-start gap-3 px-3 py-2.5">
                    <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md", o.destructive ? "bg-danger-bg text-danger" : "bg-success-bg text-success")}><I size={13} /></span>
                    <p className="min-w-0 flex-1 font-mono text-[12.5px] text-text [overflow-wrap:anywhere]">{o.description}</p>
                    {o.destructive && <Badge tone="danger">destructive</Badge>}
                  </li>
                );
              })}
              {ops.length === 0 && !refused && <li className="px-3 py-4 text-[13px] text-text-faint">{planQuery.data?.empty || ops.length === 0 ? "No database change: only the file is written. A minimum length, the order, the layout and list visibility are kept there." : ""}</li>}
            </ul>
          )}
          {(planQuery.data?.warnings.length ?? 0) > 0 && (
            <ul className="flex flex-col gap-1 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">
              {planQuery.data!.warnings.map((w, i) => <li key={i} className="[overflow-wrap:anywhere]">{w}</li>)}
            </ul>
          )}
          {lines.length > 0 && (
            <div className="rounded-lg border border-border">
              <p className="border-b border-border px-3 py-2 text-[13px] font-medium">What this does to the {plural(impact?.row_count ?? 0, "row")} already there</p>
              <ul className="divide-y divide-border">
                {lines.map((l, i) => (
                  <li key={i} className="flex items-start gap-2.5 px-3 py-2">
                    <CircleAlert size={14} className={cn("mt-0.5 shrink-0", l.risk === "fails" ? "text-warning" : l.risk === "loses" ? "text-danger" : "text-text-faint")} />
                    <p className="min-w-0 flex-1 text-[12.5px]">
                      <span className="font-mono font-medium">{l.field}</span> <span className={l.risk === "fails" ? "text-warning" : l.risk === "loses" ? "text-danger" : "text-text-muted"}>{l.text}</span>
                      {l.examples && l.examples.length > 0 && <span className="block text-text-faint">e.g. {l.examples.map((x) => `“${x}”`).join(", ")}</span>}
                    </p>
                    {l.risk === "fails" && <Badge tone="warning">will fail</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {destructive.length > 0 && !errors.length && (
            <div className="flex flex-col gap-2.5 rounded-lg border border-danger/40 p-3">
              <p className="text-[13px] font-medium text-danger">{plural(destructive.length, "change")} can lose data.</p>
              <label className="flex items-center gap-2.5 text-[13px]"><Checkbox checked={backup} onChange={setBackup} label="I have a recent backup" /> I have a recent backup of <span className="font-mono">{table}</span></label>
              <label className="flex flex-col gap-1 text-[13px]"><span>Type <span className="font-mono font-medium">{table}</span> to confirm</span><Input mono value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
            </div>
          )}
        </div>
      )}
      {tab === "diff" && <DiffView lines={diff} />}
      {tab === "cli" && (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-text-muted">Prefer to migrate from a terminal? Save the file, then run this in a fresh process — it reloads every schema from disk.</p>
          <CodeBlock lang="text" code={cmd} toolbar={<Terminal size={13} className="text-text-faint" />} />
        </div>
      )}
    </Dialog>
  );
}
