import { useEffect, useRef, useState } from "react";
import { Check, KeyRound, Lock, Moon, Palette, Pencil, RotateCcw, SlidersHorizontal, Sun, Undo2 } from "lucide-react";
import { useTheme } from "@engine/theme/ThemeContext";
import { cn } from "../../lib/cn";
import { formatBytes, formatNumber, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { isEditableTarget, usePhone } from "../../lib/hooks";
import { CURRENT_USER } from "../../data/db";
import { effectiveValue, settingGroup, settingsStore, setSetting, type SettingRec } from "../../data/admin";
import { usePageCrumb } from "../../shell/crumbs";
import { PresetSwatch } from "../../shell/ThemeMenu";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { Field, Input, SearchInput, Select, Switch, Textarea } from "../../ui/Inputs";
import { Sheet } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Toolbar, rel } from "../kit";

export const OPEN_THEME_STUDIO = "proto:open-theme-studio";
const GROUPS: Record<string, { label: string; hint: string }> = {
  admin: { label: "Console", hint: "This console's name, environment label and retention." },
  authn: { label: "Sign-in & sessions", hint: "Passwords, lockouts, sessions and access keys." },
  relay: { label: "API server", hint: "Rate limits, CORS and error detail." },
  lineup: { label: "Background workers", hint: "Worker processes, queues and the execution log." },
  pgdb: { label: "Database", hint: "Connection pool and query timeouts." },
  filer: { label: "Files", hint: "Upload limits, scanning and retention. Friendlier controls live in File Manager." },
  hr: { label: "HR plugin", hint: "Settings the hr plugin declares." },
};
const groupLabel = (g: string) => GROUPS[g]?.label ?? g;

/** "26214400 bytes" is honest but unreadable: say it the human way too. */
function friendly(s: SettingRec, raw: string): string | null {
  const n = Number(raw);
  if (raw === "" || Number.isNaN(n)) return null;
  if (s.unit === "bytes") return formatBytes(n);
  if (s.unit === "ms" && n >= 1000) return `${formatNumber(n / 1000)} seconds`;
  if (s.unit === "hours" && n >= 48) return `${formatNumber(Math.round((n / 24) * 10) / 10)} days`;
  if (s.unit === "minutes" && n >= 120) return `${formatNumber(Math.round((n / 60) * 10) / 10)} hours`;
  return null;
}
function show(s: SettingRec, raw: string) {
  if (s.secret) return raw ? "•••••••• set" : "Not set";
  if (s.type === "bool") return raw === "true" ? "On" : "Off";
  if (raw === "") return "(empty)";
  if (s.type === "int" || s.type === "float") return `${formatNumber(Number(raw))}${s.unit ? ` ${s.unit}` : ""}`;
  return raw;
}
function validate(s: SettingRec, v: string): string | null {
  if (s.type === "int") return /^-?\d+$/.test(v.trim()) ? (Number(v) < 0 ? "Can't be negative." : null) : "Whole number.";
  if (s.type === "float") return v.trim() !== "" && !Number.isNaN(Number(v)) ? null : "A number.";
  return null;
}
const changed = (s: SettingRec) => s.value !== null && s.value !== String(s.default ?? "");
const cli = (s: SettingRec, v = "<value>") => `arc settings set ${s.key} ${/\s/.test(v) ? JSON.stringify(v) : v}${s.secret ? " --secret" : ""}`;

type Filter = "all" | "changed" | "server";

export function SettingsPage() {
  usePageCrumb(null, []);
  const settings = settingsStore.use();
  const toast = useToast();
  const phone = usePhone();
  const [group, setGroup] = useState("all");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const groups = [...new Set(settings.map((s) => settingGroup(s.key)))];
  const t = q.trim().toLowerCase();
  const rows = settings.filter((s) => (group === "all" || settingGroup(s.key) === group) && (filter === "all" || (filter === "changed" ? changed(s) : s.operator_only)) && (!t || `${s.key} ${s.doc} ${effectiveValue(s)}`.toLowerCase().includes(t)));
  const byGroup = groups.map((g) => [g, rows.filter((s) => settingGroup(s.key) === g)] as const).filter(([, xs]) => xs.length);
  const nChanged = settings.filter(changed).length;
  const quickToggle = (s: SettingRec, v: boolean) => {
    const before = s.value;
    const next = String(v) === String(s.default) ? null : String(v);
    setSetting(s.key, { value: next, updated_by: CURRENT_USER.name, updated_at: NOW.toISOString() });
    toast.success(`${s.key} ${v ? "on" : "off"}`, undefined, { label: "Undo", run: () => setSetting(s.key, { value: before }) });
  };
  const current = settings.find((s) => s.key === open);

  return (
    <PageFrame title="Settings" description="Your appearance, and the runtime settings every module reads — each with its default and the reason it's set." width="max-w-6xl">
      <Appearance />
      <Toolbar right={<span className="tnum">{plural(rows.length, "setting")}</span>}>
        <SearchInput inputRef={searchRef} value={q} onChange={setQ} placeholder="Key, description or value…" kbd="/" className="w-full sm:w-72" />
        <FilterPills label="Show" value={filter} onChange={setFilter} items={[{ value: "all", label: "All", count: settings.length }, { value: "changed", label: "Changed", count: nChanged, tone: "accent" }, { value: "server", label: "Server-only", count: settings.filter((s) => s.operator_only).length }]} />
        {phone && <Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group"><option value="all">All groups</option>{groups.map((g) => <option key={g} value={g}>{groupLabel(g)}</option>)}</Select>}
      </Toolbar>
      <div className="flex gap-6">
        {!phone && (
          <nav aria-label="Setting groups" className="sticky top-0 hidden w-48 shrink-0 self-start md:block">
            {[["all", "All settings", settings.length] as const, ...groups.map((g) => [g, groupLabel(g), settings.filter((s) => settingGroup(s.key) === g).length] as const)].map(([g, label, n]) => (
              <button key={g} type="button" onClick={() => setGroup(g)} aria-current={group === g} className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px]", group === g ? "bg-selected font-medium text-accent-text" : "text-text-muted hover:bg-hover")}>
                <span className="flex-1 truncate">{label}</span><span className="tnum text-[12px] text-text-faint">{n}</span>
              </button>
            ))}
          </nav>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {byGroup.length === 0 && <EmptyState icon={<SlidersHorizontal size={20} />} title="No settings match" action={<Button size="sm" onClick={() => { setQ(""); setFilter("all"); setGroup("all"); }}>Clear filters</Button>} />}
          {byGroup.map(([g, xs]) => (
            <Section key={g} title={<span className="flex items-baseline gap-2">{groupLabel(g)}<span className="font-mono text-[12px] font-normal text-text-faint">{g}_*</span></span>} description={GROUPS[g]?.hint}>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-card">
                {xs.map((s) => {
                  const v = effectiveValue(s);
                  const f = friendly(s, v);
                  return (
                    <li key={s.key} className={cn("flex items-center gap-3 px-4 py-3 transition-colors hover:bg-hover", open === s.key && "bg-selected")}>
                      <button type="button" onClick={() => setOpen(s.key)} className="flex min-w-0 flex-1 flex-col gap-1 text-left outline-none focus-visible:underline sm:flex-row sm:items-center sm:gap-4">
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[13px] font-medium">{s.key}</span>
                            {changed(s) && <span className="h-1.5 w-1.5 rounded-full bg-accent-action" title="Changed from the default" />}
                            {s.operator_only && <Badge title="Can only be changed on the server"><Lock size={10} /> server</Badge>}
                            {s.secret && <Badge><KeyRound size={10} /> secret</Badge>}
                            {s.doc !== s.code_doc && <Badge tone="info" title={`Description edited by ${s.doc_by}`}>note</Badge>}
                          </span>
                          <span className="mt-0.5 line-clamp-2 block text-[12.5px] text-text-faint">{s.doc}</span>
                        </span>
                        <span className="flex flex-col sm:w-52 sm:shrink-0 sm:items-end sm:text-right">
                          {s.type !== "bool" || s.operator_only ? <span className={cn("max-w-full truncate text-[13px]", s.type === "str" && !s.secret ? "font-mono" : "tnum", changed(s) ? "font-medium" : "text-text-muted")}>{show(s, v)}</span> : null}
                          {(f || changed(s)) && <span className="text-[12px] text-text-faint">{f}{f && changed(s) ? " · " : ""}{changed(s) ? `default ${show(s, String(s.default ?? ""))}` : ""}</span>}
                        </span>
                      </button>
                      {s.type === "bool" && !s.operator_only && <Switch checked={v === "true"} onChange={(x) => quickToggle(s, x)} label={s.key} />}
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}
        </div>
      </div>
      {current && <Sheet label={current.key} onClose={() => setOpen(null)} width={540}><SettingSheet key={current.key} s={current} onClose={() => setOpen(null)} /></Sheet>}
    </PageFrame>
  );
}

function Appearance() {
  const { presets, presetName, setPresetName } = useTheme();
  const toast = useToast();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-selected text-accent-text"><Palette size={17} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">Your appearance</p>
          <p className="text-[12.5px] text-text-faint">Just for you, saved to your account. Publish a theme for everyone from the studio.</p>
        </div>
        <Button size="sm" icon={<SlidersHorizontal size={14} />} onClick={() => window.dispatchEvent(new Event(OPEN_THEME_STUDIO))}>Theme studio</Button>
      </div>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {presets.map((p) => {
          const on = p.name === presetName;
          return (
            <button key={p.name} type="button" role="radio" aria-checked={on} onClick={() => { setPresetName(p.name); toast.success(`Theme: ${p.name}`); }}
              className={cn("flex items-center gap-2.5 rounded-lg border p-2 text-left transition-colors", on ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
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

function SettingSheet({ s, onClose }: { s: SettingRec; onClose: () => void }) {
  const toast = useToast();
  const current = effectiveValue(s);
  const [v, setV] = useState(current);
  const [doc, setDoc] = useState(s.doc);
  const [editDoc, setEditDoc] = useState(false);
  const err = s.operator_only ? null : validate(s, v);
  const dirty = (!s.operator_only && v !== current) || doc !== s.doc;
  const def = s.default === null ? "" : String(s.default);
  const save = () => {
    if (!dirty || err) return;
    const before = { value: s.value, doc: s.doc, doc_by: s.doc_by, doc_at: s.doc_at, updated_by: s.updated_by, updated_at: s.updated_at };
    const patch: Partial<SettingRec> = {};
    if (!s.operator_only && v !== current) Object.assign(patch, { value: v === def ? null : v.trim(), updated_by: CURRENT_USER.name, updated_at: NOW.toISOString() });
    if (doc !== s.doc) Object.assign(patch, doc.trim() === "" || doc === s.code_doc ? { doc: s.code_doc, doc_by: null, doc_at: null } : { doc: doc.trim(), doc_by: CURRENT_USER.name, doc_at: NOW.toISOString() });
    setSetting(s.key, patch);
    toast.success(`${s.key} saved`, "value" in patch ? `${show(s, current)} → ${show(s, v)}` : "Description updated.", { label: "Undo", run: () => setSetting(s.key, before) });
    onClose();
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveRef.current(); } };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const f = friendly(s, v);

  return (
    <SheetFrame title={<span className="font-mono">{s.key}</span>} subtitle={<span className="flex flex-wrap items-center gap-1.5">{groupLabel(settingGroup(s.key))}<span className="text-text-faint">·</span><span className="font-mono text-[12px]">{s.type}</span>{s.operator_only && <Badge><Lock size={10} /> server only</Badge>}</span>} onClose={onClose}
      footer={<>{dirty && <span className="mr-auto text-[12.5px] text-text-faint">Unsaved changes</span>}<Button variant="ghost" onClick={onClose}>{dirty ? "Cancel" : "Close"}</Button>{(dirty || !s.operator_only) && <Button variant="primary" kbd="⌘S" disabled={!dirty || !!err} onClick={save}>Save</Button>}</>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {s.operator_only ? (
          <Section title="Value">
            <p className="text-[15px] font-medium">{show(s, current)}</p>
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-sunken/50 p-3.5">
              <p className="flex items-start gap-2 text-[13px] text-text-muted"><Lock size={14} className="mt-0.5 shrink-0" /> {s.secret ? "Secrets never pass through the console." : "This one can only be changed on the server, where whoever runs it can see the effect."} Run:</p>
              <CodeBlock code={cli(s)} lang="text" />
            </div>
          </Section>
        ) : (
          <Section title="Value" aside={v !== def && <Button size="xs" variant="ghost" icon={<RotateCcw size={12} />} onClick={() => setV(def)}>Use default</Button>}>
            {s.type === "bool" ? (
              <Segmented label="Value" value={v === "true" ? "true" : "false"} onChange={setV} items={[{ value: "true", label: "On" }, { value: "false", label: "Off" }]} />
            ) : (
              <Field label={<span className="sr-only">Value</span>} htmlFor="set-v" error={err} hint={!err && (f ? `= ${f}` : undefined)}>
                <Input id="set-v" autoFocus mono={s.type === "str"} inputMode={s.type === "int" ? "numeric" : s.type === "float" ? "decimal" : undefined} value={v} onChange={(e) => setV(e.target.value)} invalid={!!err} trailing={s.unit && <span className="pr-2.5 text-[12.5px] text-text-faint">{s.unit}</span>} onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
              </Field>
            )}
            <p className="text-[12.5px] text-text-faint">Default: <span className="font-medium text-text-muted">{show(s, def)}</span>{v === def && " — saving this clears the override."}</p>
            {!s.operator_only && v !== current && !err && <p className="text-[12.5px] text-text-faint">Or from a shell: <Mono>{cli(s, v)}</Mono></p>}
          </Section>
        )}
        <Section title="Why it's set" aside={!editDoc && <Button size="xs" variant="ghost" icon={<Pencil size={12} />} onClick={() => setEditDoc(true)}>Edit</Button>}>
          {editDoc ? (
            <Textarea autoFocus rows={4} value={doc} onChange={(e) => setDoc(e.target.value)} placeholder={s.code_doc} />
          ) : <p className="text-[13.5px] leading-relaxed">{doc}</p>}
          {s.doc !== s.code_doc && (
            <div className="flex flex-col gap-1.5 rounded-lg bg-sunken/60 p-3 text-[12.5px]">
              <span className="text-text-faint">Note added by {s.doc_by} {rel(s.doc_at)}. The code says:</span>
              <span className="text-text-muted">{s.code_doc}</span>
              <Button size="xs" variant="ghost" className="self-start" icon={<Undo2 size={12} />} onClick={() => { setDoc(s.code_doc); setEditDoc(false); }}>Use the code's description</Button>
            </div>
          )}
          {editDoc && <p className="text-[12px] text-text-faint">A note for the next admin — why this value, and who asked for it. Empty restores the code's text.</p>}
        </Section>
        <KV items={[
          ["Source", s.value === null ? "Default from code" : <span>Set by {s.updated_by ?? "an operator"} · {rel(s.updated_at)}</span>],
          ["Type", <Mono>{s.type}</Mono>],
          ["Key", <Mono>{s.key}</Mono>],
        ]} />
      </div>
    </SheetFrame>
  );
}
