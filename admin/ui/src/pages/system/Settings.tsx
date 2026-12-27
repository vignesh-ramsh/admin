import { useEffect, useRef, useState } from "react";
import { CircleAlert, Check, Loader2, Lock, Moon, Palette, Pencil, Plus, RotateCcw, RotateCw, SlidersHorizontal, Sun, TriangleAlert, Undo2 } from "lucide-react";
import { settings as settingsApi } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import type { SettingEntry, SettingWhen } from "@/api/types";
import { useTheme } from "@/theme/ThemeContext";
import { cn } from "../../lib/cn";
import { plural } from "../../lib/format";
import { isEditableTarget } from "../../lib/hooks";
import { appliesOf, cliSet, defaultLabel, defaultText, effective, friendly, groupOf, isChanged, isWaiting, norm, problem, processesText, show, typeOf, unitOf, useInvalidateSettings, useSettings, type SettingType } from "../../data/settings";
import { usePageCrumb } from "../../shell/crumbs";
import { PresetSwatch } from "../../shell/ThemeMenu";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Field, Input, SearchInput, Select, Switch, Textarea } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Toolbar, rel } from "../kit";
import { sideWheel } from "../../lib/sideWheel";

export const OPEN_THEME_STUDIO = "proto:open-theme-studio";
const GROUPS: Record<string, { label: string; hint: string }> = {
  admin: { label: "Console", hint: "This console's name, environment label and retention." },
  authn: { label: "Sign-in & sessions", hint: "Passwords, lockouts, sessions and access keys." },
  relay: { label: "API server", hint: "Rate limits, CORS and error detail." },
  lineup: { label: "Background workers", hint: "Worker processes, queues and the execution log." },
  pgdb: { label: "Database", hint: "Connection pool and query timeouts." },
  filer: { label: "Files", hint: "Upload limits, scanning and retention. Friendlier controls live in File Manager." },
};
const groupLabel = (g: string) => GROUPS[g]?.label ?? g;

type Filter = "all" | "changed" | "server" | "restart" | "waiting";
const matches = (s: SettingEntry, f: Filter) =>
  f === "all" || (f === "changed" ? isChanged(s) : f === "server" ? s.operator_only : f === "restart" ? appliesOf(s) === "restart" : isWaiting(s));

export function SettingsPage() {
  usePageCrumb(null, []);
  const query = useSettings();
  const invalidate = useInvalidateSettings();
  const toast = useToast();
  const [group, setGroup] = useState("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const settings = query.data ?? [];
  const groups = [...new Set(settings.map((s) => groupOf(s.key)))];
  const t = q.trim().toLowerCase();
  const rows = settings.filter((s) => (group === "all" || groupOf(s.key) === group) && matches(s, filter) && (!t || `${s.key} ${s.doc} ${effective(s)}`.toLowerCase().includes(t)));
  const waiting = settings.filter(isWaiting);
  const restartCount = settings.filter((s) => appliesOf(s) === "restart").length;
  const byGroup = groups.map((g) => [g, rows.filter((s) => groupOf(s.key) === g)] as const).filter(([, xs]) => xs.length);
  const current = settings.find((s) => s.key === open);

  const quickToggle = async (s: SettingEntry, v: boolean) => {
    const before = s.value;
    try {
      const later = waitsAfter(s, await settingsApi.set(s.key, String(v)));
      await invalidate();
      toast.success(later ? `${s.key} ${v ? "on" : "off"} — requires Restart to take effect` : `${s.key} ${v ? "on" : "off"}`, undefined, { label: "Undo", run: () => void (before === null ? settingsApi.clear(s.key) : settingsApi.set(s.key, before)).then(invalidate).catch((e) => toast.error("Could not undo", actionError(e))) });
    } catch (e) {
      toast.error(`Could not change ${s.key}`, actionError(e));
    }
  };

  let body: React.ReactNode;
  if (query.isError) body = <EmptyState icon={<CircleAlert size={20} />} title="Could not load the settings" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{loadError(query.error)}</EmptyState>;
  else if (query.isPending) body = <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the settings…</p>;
  else if (settings.length === 0) body = <EmptyState icon={<SlidersHorizontal size={20} />} title="No settings yet">Settings that modules declare, or that you add, appear here.</EmptyState>;
  else body = (
    <>
      {waiting.length > 0 && <RestartBanner waiting={waiting} onOpen={setOpen} onShow={() => { setFilter("waiting"); setGroup("all"); setQ(""); }} />}
      <Toolbar right={<span className="tnum">{plural(rows.length, "setting")}</span>} search={<SearchInput inputRef={searchRef} value={q} onChange={setQ} placeholder="Key, description or value…" kbd="/" className="w-44 sm:w-72" />} pills={<FilterPills label="Show" value={filter} onChange={setFilter} items={[{ value: "all", label: "All", count: settings.length }, { value: "changed", label: "Changed", count: settings.filter(isChanged).length, tone: "accent" }, { value: "server", label: "Server-only", count: settings.filter((s) => s.operator_only).length }, ...(restartCount > 0 ? [{ value: "restart" as const, label: "Requires Restart", count: restartCount }] : []), ...(waiting.length > 0 || filter === "waiting" ? [{ value: "waiting" as const, label: "Waiting for restart", count: waiting.length, tone: "warning" as const }] : [])]} />} filters={<Select className="md:hidden" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group"><option value="all">All groups</option>{groups.map((g) => <option key={g} value={g}>{groupLabel(g)}</option>)}</Select>} active={group !== "all" ? 1 : 0} onClear={() => setGroup("all")} />
      <div className="flex gap-6">
        <nav aria-label="Setting groups" className="sticky top-0 hidden w-44 shrink-0 self-start md:block lg:w-48">
          {[["all", "All settings", settings.length] as const, ...groups.map((g) => [g, groupLabel(g), settings.filter((s) => groupOf(s.key) === g).length] as const)].map(([g, label, n]) => (
            <button key={g} type="button" onClick={() => setGroup(g)} aria-current={group === g} className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px]", group === g ? "bg-selected font-medium text-accent-text" : "text-text-muted hover:bg-hover")}>
              <span className="flex-1 truncate">{label}</span><span className="tnum text-[12px] text-text-faint">{n}</span>
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {byGroup.length === 0 && <EmptyState icon={<SlidersHorizontal size={20} />} title="No settings match" action={<Button size="sm" onClick={() => { setQ(""); setFilter("all"); setGroup("all"); }}>Clear filters</Button>} />}
          {byGroup.map(([g, xs]) => (
            <Section key={g} title={<span className="flex items-baseline gap-2">{groupLabel(g)}<span className="font-mono text-[12px] font-normal text-text-faint">{g}_*</span></span>} description={GROUPS[g]?.hint}>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-card">
                {xs.map((s) => <SettingRow key={s.key} s={s} selected={open === s.key} onOpen={() => setOpen(s.key)} onToggle={(x) => void quickToggle(s, x)} />)}
              </ul>
            </Section>
          ))}
        </div>
      </div>
    </>
  );

  return (
    <PageFrame title="Settings" description="Your appearance, and the runtime settings every module reads — each with its default and what it is for." width="max-w-6xl" actions={query.isSuccess && <Button icon={<Plus size={15} />} onClick={() => setAdding(true)}>New setting</Button>}>
      <Appearance />
      {body}
      {current && <Sheet label={current.key} onClose={() => setOpen(null)} width={540}><SettingSheet key={current.key} s={current} onClose={() => setOpen(null)} /></Sheet>}
      {adding && <NewSettingDialog existing={settings.map((s) => s.key)} onClose={() => setAdding(false)} onCreated={(key) => { setAdding(false); setOpen(key); }} />}
    </PageFrame>
  );
}

function Appearance() {
  const { presets, presetName, setPresetName } = useTheme();
  const toast = useToast();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-card">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-selected text-accent-text"><Palette size={17} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">Your appearance</p>
          <p className="hidden text-[12.5px] text-text-faint sm:block">Just for you, saved to your account. Publish a theme for everyone from the studio.</p>
        </div>
        <Button size="sm" icon={<SlidersHorizontal size={14} />} onClick={() => window.dispatchEvent(new Event(OPEN_THEME_STUDIO))}>Theme studio</Button>
      </div>
      <div ref={sideWheel} role="radiogroup" aria-label="Theme" className="scrollbar-none -mx-4 flex snap-x gap-2 overflow-x-auto px-4 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 lg:grid-cols-5">
        {presets.map((p) => {
          const on = p.name === presetName;
          return (
            <button key={p.name} type="button" role="radio" aria-checked={on} onClick={() => { setPresetName(p.name); toast.success(`Theme: ${p.name}`); }}
              className={cn("flex w-[172px] shrink-0 snap-start items-center gap-2.5 rounded-lg border p-2 text-left transition-colors sm:w-auto", on ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
              <PresetSwatch p={p} className="h-8 w-11" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{p.name}</span>
                <span className="flex items-center gap-1 text-[11.5px] text-text-faint">{p.appearance === "dark" ? <Moon size={10} /> : <Sun size={10} />}{p.appearance === "dark" ? "Dark" : "Light"}</span>
              </span>
              {on && <Check size={14} className="shrink-0 text-accent-text" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function SettingSheet({ s, onClose }: { s: SettingEntry; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSettings();
  const type = typeOf(s);
  const current = effective(s);
  const def = defaultText(s);
  const [v, setV] = useState(current);
  const [doc, setDoc] = useState(s.doc);
  const [editDoc, setEditDoc] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const valueChanged = !s.operator_only && norm(s, v) !== norm(s, current);
  const docChanged = doc.trim() !== s.doc.trim();
  const err = s.operator_only ? null : problem(s, v);
  const docErr = !docChanged ? null : doc.trim() === "" && !s.code_doc ? "Say in a sentence what this is for." : doc.length > 2000 ? "At most 2000 characters." : null;
  const dirty = valueChanged || docChanged;

  /** Put a value and a description back as they were: for Undo. */
  const restore = async (before: { value: string | null; doc: string; edited: boolean }) => {
    if (before.value === null) await settingsApi.clear(s.key); else await settingsApi.set(s.key, before.value);
    if (before.edited) await settingsApi.setDescription(s.key, before.doc); else await settingsApi.resetDescription(s.key);
    await invalidate();
  };
  const save = async () => {
    if (!dirty || err || docErr || saving) return;
    const before = { value: s.value, doc: s.doc, edited: s.doc_edited };
    setSaving(true);
    setServerError(null);
    try {
      // a value that is the default again clears the override, rather than writing the default down
      let answer: SettingWhen | undefined;
      if (valueChanged) answer = await (norm(s, v) === norm(s, def) ? settingsApi.clear(s.key) : settingsApi.set(s.key, v.trim()));
      if (docChanged) await (doc.trim() === "" || doc.trim() === s.code_doc ? settingsApi.resetDescription(s.key) : settingsApi.setDescription(s.key, doc.trim()));
      await invalidate();
      const restartLater = valueChanged && waitsAfter(s, answer);
      const title = restartLater ? `${s.key} saved — requires Restart to take effect` : valueChanged && appliesOf(s) === "deploy" ? `${s.key} saved — requires Deploy to take effect` : `${s.key} saved`;
      toast.success(title, valueChanged ? `${show(s, current)} → ${show(s, v)}` : "Description updated.", { label: "Undo", run: () => void restore(before).catch((e) => toast.error("Could not undo", actionError(e))) });
      onClose();
    } catch (e) {
      void invalidate(); // the first of two calls may have gone through
      setServerError(actionError(e));
    } finally {
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saveRef.current(); } };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const f = friendly(s, v);
  const unit = unitOf(s.key);

  return (
    <SheetFrame title={<span className="block whitespace-normal font-mono [overflow-wrap:anywhere]">{s.key}</span>} subtitle={<span className="flex flex-wrap items-center gap-1.5">{groupLabel(groupOf(s.key))}<span className="text-text-faint">·</span><span className="font-mono text-[12px]">{type}</span>{s.operator_only && <Badge><Lock size={10} /> server only</Badge>}</span>} onClose={onClose}
      footer={<>{dirty && <span className="mr-auto text-[12.5px] text-text-faint">Unsaved changes</span>}<Button variant="ghost" onClick={onClose}>{dirty ? "Cancel" : "Close"}</Button><Button variant="primary" kbd="⌘S" disabled={!dirty || !!err || !!docErr || saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button></>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <RequiresBanner s={s} />
        {s.operator_only ? (
          <Section title="Value">
            <p className="text-[15px] font-medium">{show(s, current)}</p>
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-sunken/50 p-3.5">
              <p className="flex items-start gap-2 text-[13px] text-text-muted"><Lock size={14} className="mt-0.5 shrink-0" /> This one can only be changed on the server, where whoever runs it can see the effect. Run:</p>
              <CodeBlock code={cliSet(s.key)} lang="text" />
            </div>
          </Section>
        ) : (
          <Section title="Value" aside={norm(s, v) !== norm(s, def) && <Button size="xs" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => setV(def)}>Use default</Button>}>
            {type === "bool" ? (
              <Segmented label="Value" value={norm(s, v)} onChange={setV} items={[{ value: "true", label: "On" }, { value: "false", label: "Off" }]} />
            ) : (
              <Field label={<span className="sr-only">Value</span>} htmlFor="set-v" error={err} hint={!err && (f ? `= ${f}` : undefined)}>
                <Input id="set-v" autoFocus mono={type === "str"} inputMode={type === "int" ? "numeric" : type === "float" ? "decimal" : undefined} value={v} onChange={(e) => { setServerError(null); setV(e.target.value); }} invalid={!!err} trailing={unit && <span className="pr-2.5 text-[12.5px] text-text-faint">{unit}</span>} onKeyDown={(e) => { if (e.key === "Enter") void save(); }} />
              </Field>
            )}
            <p className="text-[12.5px] text-text-faint">Default: <span className="font-medium text-text-muted">{defaultLabel(s)}</span>{norm(s, v) === norm(s, def) && s.value !== null && " — saving this clears the override."}</p>
            {valueChanged && !err && <p className="text-[12.5px] text-text-faint">Or from a shell: <Mono>{cliSet(s.key, v)}</Mono></p>}
          </Section>
        )}
        <Section title="What it is for" aside={!editDoc && <Button size="xs" variant="ghost" icon={<Pencil size={12} />} onClick={() => setEditDoc(true)}>Edit</Button>}>
          {editDoc ? (
            <Field label={<span className="sr-only">Description</span>} htmlFor="set-doc" error={docErr}><Textarea id="set-doc" autoFocus rows={4} value={doc} onChange={(e) => { setServerError(null); setDoc(e.target.value); }} placeholder={s.code_doc} invalid={!!docErr} /></Field>
          ) : <p className="text-[13.5px] leading-relaxed">{doc || "No description."}</p>}
          {s.doc_edited && s.code_doc && (
            <div className="flex flex-col gap-1.5 rounded-lg bg-sunken/60 p-3 text-[12.5px]">
              <span className="text-text-faint">Note added{s.doc_by ? ` by ${s.doc_by}` : ""}{s.doc_at ? ` ${rel(s.doc_at)}` : ""}. The code says:</span>
              <span className="text-text-muted">{s.code_doc}</span>
              <Button size="xs" variant="ghost" className="self-start" icon={<Undo2 size={12} />} onClick={() => { setDoc(s.code_doc); setEditDoc(false); }}>Use the code's description</Button>
            </div>
          )}
          {editDoc && <p className="text-[12px] text-text-faint">A note for the next admin: why this value, and who asked for it.{s.code_doc ? " Empty restores the code's text." : ""}</p>}
        </Section>
        <KV items={[
          ["Source", s.value === null ? "Default from code" : "Set on this server"],
          ["Type", <Mono>{type}</Mono>],
          ["Key", <Mono>{s.key}</Mono>],
        ]} />
        {serverError && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">{serverError}</p>}
      </div>
    </SheetFrame>
  );
}

/** Whether a save of a `restart` setting leaves processes on the old value: as the server answered (a value put back
 *  to what they started with waits for nothing), or, from a server that does not say, whenever it is `restart`. */
function waitsAfter(s: SettingEntry, answer: SettingWhen | undefined): boolean {
  if (appliesOf(s) !== "restart") return false;
  return answer?.waiting === undefined ? true : answer.waiting.length > 0;
}

/** What a setting needs before a saved change takes effect: "Restart", or "Deploy" for the few only `arc deploy`
 *  reads. Null for a live one (most of them), and when the server sends no label. */
const needs = (s: SettingEntry): "Restart" | "Deploy" | null => (appliesOf(s) === "restart" ? "Restart" : appliesOf(s) === "deploy" ? "Deploy" : null);

/** The pill at the top right of a setting's card. Amber while a saved change is not in use yet. */
function RequiresPill({ s, className }: { s: SettingEntry; className?: string }) {
  const n = needs(s);
  if (!n) return null;
  const waiting = isWaiting(s);
  const title = waiting ? `Saved, not in use yet: ${processesText(s.waiting!)} still on the value they started with.` : `A saved change takes effect after ${n === "Restart" ? "ARC restarts (arc restart)" : "the next arc deploy"}.`;
  return <Badge tone={waiting ? "warning" : "neutral"} dot={waiting} title={title} className={className}>Requires {n}</Badge>;
}

/** At the top of the pop-up, for a setting a saved change does not reach until ARC restarts (or deploys). */
function RequiresBanner({ s }: { s: SettingEntry }) {
  const n = needs(s);
  if (!n) return null;
  return (
    <div role="note" className="flex items-center gap-2.5 rounded-lg bg-warning-bg px-3.5 py-2.5 text-[13px] font-medium text-warning">
      <TriangleAlert size={15} className="shrink-0" />Requires {n} to take effect.
    </div>
  );
}

/** One setting in the list. Every row is the same height: the description is cut to two lines and the value to one,
 *  and the pop-up shows them whole. Wider screens: the value in a column on the right, the pill at its top. Phones:
 *  key, description, then the value, the pill and the switch on the last line, so the key keeps the full width.
 *  The whole row opens the pop-up (a button under the content); only the switch is a control of its own. */
function SettingRow({ s, selected, onOpen, onToggle }: { s: SettingEntry; selected: boolean; onOpen: () => void; onToggle: (v: boolean) => void }) {
  const v = effective(s);
  const f = friendly(s, v);
  const changed = isChanged(s);
  const toggle = typeOf(s) === "bool" && !s.operator_only;
  const sub = [f, changed ? `default ${defaultLabel(s)}` : null].filter(Boolean).join(" · ");
  return (
    <li className={cn("relative h-[112px] px-4 py-3 transition-colors hover:bg-hover sm:h-[88px]", selected && "bg-selected")}>
      <button type="button" onClick={onOpen} aria-label={s.key} className="absolute inset-0 h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500" />
      <div className="pointer-events-none relative flex h-full min-w-0 flex-col gap-1 sm:flex-row sm:gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex h-5 min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-[13px] font-medium">{s.key}</span>
            {changed && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent-action" title="Changed from the default" />}
            {s.operator_only && <Badge className="shrink-0" title="Can only be changed on the server"><Lock size={10} /> server</Badge>}
            {s.doc_edited && <Badge className="shrink-0" tone="info" title={s.doc_by ? `Description edited by ${s.doc_by}` : "Description edited"}>note</Badge>}
          </div>
          <p className="line-clamp-2 text-[12.5px] leading-[18px] text-text-faint">{s.doc || "No description."}</p>
        </div>
        <div className="mt-auto flex h-6 min-w-0 items-center gap-2 sm:mt-0 sm:h-auto sm:w-44 sm:shrink-0 sm:flex-col sm:items-end sm:gap-1 lg:w-52">
          <RequiresPill s={s} className="order-2 sm:order-none" />
          <div className="order-1 flex min-w-0 flex-1 items-baseline gap-1.5 sm:order-none sm:w-full sm:flex-none sm:flex-col sm:items-end sm:gap-0 sm:text-right">
            {!toggle && <span className={cn("min-w-0 truncate text-[13px] sm:max-w-full", typeOf(s) === "str" ? "font-mono" : "tnum", changed ? "font-medium" : "text-text-muted")}>{show(s, v)}</span>}
            {sub && <span className="min-w-0 shrink-[3] truncate text-[12px] text-text-faint sm:max-w-full">{sub}</span>}
          </div>
          {toggle && <span className="pointer-events-auto order-3 shrink-0 sm:order-none"><Switch checked={norm(s, v) === "true"} onChange={onToggle} label={s.key} /></span>}
        </div>
      </div>
    </li>
  );
}

/** Above the list when some saved settings are not in use yet: which, in how many processes, and what to run. */
function RestartBanner({ waiting, onShow, onOpen }: { waiting: SettingEntry[]; onShow: () => void; onOpen: (key: string) => void }) {
  const byPid = new Map<number, { pid: number; role: string }>();
  for (const s of waiting) for (const p of s.waiting ?? []) byPid.set(p.pid, p);
  const ps = [...byPid.values()];
  return (
    <section role="status" aria-label="Settings waiting for a restart" className="flex flex-col gap-3 rounded-xl border border-border bg-warning-bg p-3.5 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface text-warning"><RotateCw size={15} /></span>
        <div className="min-w-0 flex-1 text-[13px]">
          <p className="font-semibold text-warning">{plural(waiting.length, "saved setting")} {waiting.length === 1 ? "requires" : "require"} Restart to take effect</p>
          <p className="mt-0.5 text-text-muted">{processesText(ps)} still {ps.length === 1 ? "uses" : "use"} the {waiting.length === 1 ? "value" : "values"} {ps.length === 1 ? "it" : "they"} started with. Run <Mono>arc restart</Mono> on the server to put {waiting.length === 1 ? "it" : "them"} in use.</p>
          <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            {waiting.map((s) => <button key={s.key} type="button" onClick={() => onOpen(s.key)} className="min-w-0 font-mono text-[12.5px] text-text underline-offset-2 [overflow-wrap:anywhere] hover:underline">{s.key}</button>)}
          </p>
        </div>
      </div>
      <Button size="sm" variant="ghost" className="self-end sm:self-start" onClick={onShow}>Show only these</Button>
    </section>
  );
}

const KEY_RE = /^[a-z][a-z0-9_]*[a-z0-9]$/;
const TYPES: { value: SettingType; label: string }[] = [{ value: "str", label: "Text" }, { value: "int", label: "Whole number" }, { value: "float", label: "Number" }, { value: "bool", label: "On / off" }];

function NewSettingDialog({ existing, onClose, onCreated }: { existing: string[]; onClose: () => void; onCreated: (key: string) => void }) {
  const toast = useToast();
  const invalidate = useInvalidateSettings();
  const [key, setKey] = useState("");
  const [type, setType] = useState<SettingType>("str");
  const [value, setValue] = useState("");
  const [description, setDescription] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const k = key.trim();
  const keyErr = !k ? null : !KEY_RE.test(k) ? "Lowercase letters, digits and underscores, like myplugin_batch_size." : existing.includes(k) ? "That setting already exists." : null;
  const valueErr = type === "bool" ? null : problem({ type }, value);
  const ok = !!k && !keyErr && !valueErr && !!description.trim() && (type === "bool" || value.trim() !== "");
  const save = async () => {
    if (!ok || saving) return;
    setSaving(true);
    try {
      await settingsApi.create({ key: k, value: type === "bool" ? (value === "true" ? "true" : "false") : value.trim(), type, description: description.trim() });
      await invalidate();
      toast.success(`${k} added`);
      onCreated(k);
    } catch (e) {
      setServerError(actionError(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog title="New setting" icon={<Plus size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok || saving} onClick={() => void save()}>{saving ? "Adding…" : "Add setting"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Field label="Key" htmlFor="ns-key" error={keyErr} hint={keyErr ? undefined : "Starts with the module that reads it. It can't be renamed."}><Input id="ns-key" mono autoFocus value={key} onChange={(e) => { setServerError(null); setKey(e.target.value); }} invalid={!!keyErr} placeholder="myplugin_batch_size" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" htmlFor="ns-type" hint="Fixed once created."><Select id="ns-type" value={type} onChange={(e) => { setType(e.target.value as SettingType); setValue(e.target.value === "bool" ? "false" : ""); }}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</Select></Field>
          <Field label="Value" htmlFor="ns-value" error={valueErr}>
            {type === "bool" ? <Segmented label="Value" value={value === "true" ? "true" : "false"} onChange={setValue} items={[{ value: "true", label: "On" }, { value: "false", label: "Off" }]} /> : <Input id="ns-value" mono={type === "str"} value={value} onChange={(e) => { setServerError(null); setValue(e.target.value); }} invalid={!!valueErr} />}
          </Field>
        </div>
        <Field label="What it is for" htmlFor="ns-doc" hint="One sentence for the next admin."><Textarea id="ns-doc" rows={3} value={description} onChange={(e) => { setServerError(null); setDescription(e.target.value); }} /></Field>
        {serverError && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">{serverError}</p>}
      </form>
    </Dialog>
  );
}
