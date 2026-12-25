import { useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, ChevronDown, FileCode2, FilePlus2, Lock, Puzzle, Rows3, Table2 } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { physicalName } from "../../lib/fieldTypes";
import { tableName, type SchemaFile } from "../../data/schemaFiles";
import { Button } from "../../ui/Button";
import { Field, Input, SearchInput, Select, Switch } from "../../ui/Inputs";
import { Dialog } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { TypeTile } from "./FieldList";

export type FileStatus = "sync" | "draft" | "unmigrated" | "pending" | "new";
export interface FileEntry {
  key: string;
  file: SchemaFile;
  status: FileStatus;
  changes: number;
  /** A patch: the plugin that owns the table it patches, or null when no schema file for that table is loaded. */
  target?: string | null;
}

export const STATUS_META: Record<FileStatus, { label: string; dot: string }> = {
  sync: { label: "In sync with the database", dot: "bg-transparent" },
  draft: { label: "Unsaved changes", dot: "bg-warning" },
  unmigrated: { label: "On disk, not migrated", dot: "bg-info" },
  pending: { label: "Saved, but the database is behind it", dot: "bg-info" },
  new: { label: "New — not on disk yet", dot: "bg-success" },
};

export const matchesFile = (e: FileEntry, q: string) => {
  const t = q.trim().toLowerCase();
  return !t || e.file.name.toLowerCase().includes(t) || e.file.plugin.includes(t) || physicalName(e.file.name).includes(t);
};

export function FileExplorer({ entries, active, onSelect, onNew, onAll, autoFocus }: { entries: FileEntry[]; active: string; onSelect: (key: string) => void; onNew: () => void; /** To the full list. */ onAll: () => void; autoFocus?: boolean }) {
  const activeKind = entries.find((e) => e.key === active)?.file.kind ?? "schemas";
  const [kind, setKind] = useState<"schemas" | "patches">(activeKind);
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const m = new Map<string, FileEntry[]>();
    for (const e of entries) {
      if (e.file.kind !== kind) continue;
      if (!matchesFile(e, q)) continue;
      if (!m.has(e.file.plugin)) m.set(e.file.plugin, []);
      m.get(e.file.plugin)!.push(e);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [entries, kind, q]);
  const pending = entries.filter((e) => e.status !== "sync").length;
  const count = (k: string) => entries.filter((e) => e.file.kind === k).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <p className="flex-1 text-[13px] font-semibold">Schema files {pending > 0 && <span className="ml-1 rounded-full bg-warning-bg px-1.5 py-px text-[11.5px] font-medium text-warning">{pending} pending</span>}</p>
      </div>
      <div className="flex flex-col gap-2 px-3">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-0.5" role="tablist">
          {(["schemas", "patches"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("h-7 rounded-md text-[12.5px] font-medium capitalize max-lg:h-9", kind === k ? "bg-surface text-text shadow-card" : "text-text-muted hover:text-text")}>
              {k} <span className="text-text-faint">{count(k)}</span>
            </button>
          ))}
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Find a file…" autoFocus={autoFocus} onKeyDown={(e) => { const hit = groups[0]?.[1][0]; if (e.key === "Enter" && q && hit) onSelect(hit.key); }} />
      </div>
      <div className="scrollbar-thin mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.map(([plugin, es]) => {
          const isClosed = closed.has(plugin) && !q;
          return (
            <div key={plugin} className="mb-1">
              <button type="button" onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(plugin)) n.delete(plugin); else n.add(plugin); return n; })} className="flex w-full items-center gap-1 rounded px-2 py-1 text-[12px] font-medium text-text-faint hover:text-text">
                <ChevronDown size={12} className={cn("transition-transform", isClosed && "-rotate-90")} /> {plugin}
                <span className="ml-auto font-normal">{es.length}</span>
              </button>
              {!isClosed && es.map((e) => {
                const on = e.key === active;
                const Icon = e.file.readOnly ? Lock : e.file.kind === "patches" ? Puzzle : e.file.content.child ? Rows3 : FileCode2;
                return (
                  <button key={e.key} type="button" onClick={() => onSelect(e.key)} aria-current={on ? "true" : undefined} title={STATUS_META[e.status].label} className={cn("flex h-8 w-full items-center gap-2 rounded-md pl-2 pr-2 text-left text-[13px] max-lg:h-10", on ? "bg-selected text-text" : "text-text-muted hover:bg-hover hover:text-text")}>
                    <Icon size={14} className={cn("shrink-0", on ? "text-accent-700 dark:text-accent-300" : "text-text-faint")} />
                    <span className="min-w-0 flex-1 truncate">{e.file.name}</span>
                    {e.file.kind === "patches" && (e.target ? <span className="truncate text-[11.5px] text-text-faint" title={`Patches ${e.target}'s table`}>→ {e.target}</span> : <span className="shrink-0 rounded bg-warning-bg px-1 text-[11px] font-medium text-warning" title="No schema file for this table is loaded">Target missing</span>)}
                    {e.status === "draft" && <span className="text-[11.5px] text-warning tnum">{e.changes}</span>}
                    {e.status === "new" && <span className="rounded bg-success-bg px-1 text-[11px] font-medium text-success">new</span>}
                    {e.status === "unmigrated" && <span className="rounded bg-info-bg px-1 text-[11px] font-medium text-info">not migrated</span>}
                    {e.status === "pending" && <span className="rounded bg-info-bg px-1 text-[11px] font-medium text-info">pending</span>}
                    {e.status === "draft" && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", STATUS_META[e.status].dot)} />}
                  </button>
                );
              })}
            </div>
          );
        })}
        {groups.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-text-faint">{q ? "No file matches." : kind === "patches" ? "No patches. A patch adds fields to another plugin's table." : "No schemas."}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-border p-2">
        <Button variant="primary" size="xs" icon={<FilePlus2 size={14} />} onClick={onNew}>New schema or patch</Button>
        <Button size="xs" variant="ghost" className="ml-auto" onClick={onAll}>See all files <ArrowRight size={13} /></Button>
      </div>
    </div>
  );
}

/* ================= New file ================= */

const fld = (n: number, name: string, type: string, extra: Partial<SchemaField> = {}): SchemaField => ({ id: "AA" + String(n).padStart(2, "0"), name, type, ...extra });

type TableKind = "standard" | "child" | "system";

/** The three kinds of table a schema can declare, as the dialog explains them. */
const KINDS: { id: TableKind; label: string; icon: LucideIcon; hint: string; detail: string }[] = [
  { id: "standard", label: "Standard", icon: Table2, hint: "Has its own list", detail: "Shows in the Data Browser with its own list. It gets an id, created and updated stamps, and its deleted rows go to the Trash. Add a unique field of your own (a code, number or slug) if people or other systems need to refer to rows by it." },
  { id: "child", label: "Child", icon: Rows3, hint: "Lives inside a parent", detail: "Its rows are kept inside a parent table's row. Make it first, then add a Child table field to a parent that points at it. Several tables can use the same child table." },
  { id: "system", label: "System", icon: Lock, hint: "You declare every column", detail: "Nothing is added for you: you declare every column, including the primary key. No stamps, no Trash. For a plugin's own bookkeeping. Start the name with an underscore, like _settings, to keep it out of the way." },
];

const TEMPLATES: { id: string; label: string; hint: string; kinds?: TableKind[]; fields: SchemaField[] }[] = [
  { id: "blank", label: "Blank", hint: "One name to start from.", fields: [fld(1, "name", "STRING", { length: 140, required: true, unique: true })] },
  { id: "line", label: "Line item", hint: "Description, quantity, rate, amount.", kinds: ["child"], fields: [fld(1, "description", "STRING", { length: 140, required: true }), fld(2, "quantity", "DECIMAL", { precision: 12, scale: 3, required: true, default: 1 }), fld(3, "rate", "DECIMAL", { precision: 12, scale: 2 }), fld(4, "amount", "DECIMAL", { precision: 12, scale: 2 })] },
  { id: "lookup", label: "Lookup", hint: "Code, label, active — for picklists other tables reference.", fields: [fld(1, "code", "STRING", { length: 40, required: true, unique: true }), fld(2, "label", "STRING", { length: 140, required: true }), fld(3, "is_active", "BOOLEAN", { default: true })] },
  { id: "person", label: "Person", hint: "Name, unique email, phone, birthday.", fields: [fld(1, "full_name", "STRING", { length: 140, required: true }), fld(2, "email", "EMAIL", { length: 254, required: true, unique: true }), fld(3, "phone", "PHONE", { length: 32 }), fld(4, "date_of_birth", "DATE")] },
  { id: "txn", label: "Transaction", hint: "Reference, date, amount, status, notes.", fields: [fld(1, "reference", "STRING", { length: 40, required: true, unique: true }), fld(2, "posted_on", "DATE", { required: true }), fld(3, "amount", "DECIMAL", { precision: 12, scale: 2, required: true }), fld(4, "status", "SELECT", { length: 20, options: ["Draft", "Posted", "Void"], default: "Draft" }), fld(5, "notes", "TEXT", { list: false })] },
];

/** What the table starts with: the template's fields; no template needs a unique field, but most start with one; a system table brings its own key. */
function startingFields(tpl: (typeof TEMPLATES)[number], kind: TableKind): SchemaField[] {
  const fields = tpl.fields.map((f) => ({ ...f, ...(kind === "child" ? { unique: false } : {}) }));
  return kind === "system" ? [fld(0, "id", "UUID", { primary_key: true }), ...fields] : fields;
}

/** "leave policy" → "LeavePolicy". A system table may start with "_": "_my settings" → "_my_settings". */
function fileStem(raw: string, kind: TableKind): string {
  const words = raw.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!words.length) return "";
  if (kind === "system" && raw.trim().startsWith("_")) return "_" + words.map((w) => w.toLowerCase()).join("_");
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
}

export function NewFileDialog({ files, plugins, defaultPlugin, onClose, onCreate }: { files: SchemaFile[]; /** Plugins a file can be created for. */ plugins: string[]; defaultPlugin: string; onClose: () => void; onCreate: (f: SchemaFile) => void }) {
  const [what, setWhat] = useState<"schemas" | "patches">("schemas");
  const [name, setName] = useState("");
  const [plugin, setPlugin] = useState(plugins.includes(defaultPlugin) ? defaultPlugin : plugins[0] ?? "");
  const [kind, setKind] = useState<TableKind>("standard");
  const [tplId, setTplId] = useState("blank");
  const [audit, setAudit] = useState(false);
  const targets = files.filter((f) => f.kind === "schemas" && !f.readOnly && f.plugin !== plugin);
  const [target, setTarget] = useState("");
  const tgt = target || targets[0]?.name || "";

  const templates = TEMPLATES.filter((t) => !t.kinds || t.kinds.includes(kind));
  const tpl = templates.find((t) => t.id === tplId) ?? templates[0];
  const stem = fileStem(name, kind);
  const table = stem.startsWith("_") ? stem : physicalName(stem);
  const taken = files.find((f) => f.kind === "schemas" && (f.name === stem || tableName(f) === table));
  const error =
    what === "schemas"
      ? !stem ? null : !/^_?[A-Za-z]/.test(stem) ? "Start with a letter." : taken ? `${taken.name} already exists in ${taken.plugin}.` : null
      : files.some((f) => f.kind === "patches" && f.plugin === plugin && f.name === tgt) ? `${plugin} already patches ${tgt}.` : null;
  const ok = what === "schemas" ? !!stem && !!plugin && !error : !!tgt && !!plugin && !error;

  const create = () => {
    if (!ok) return;
    if (what === "schemas") onCreate({ plugin, kind: what, name: stem, applied: false, content: { system: kind === "system", audit, child: kind === "child", fields: startingFields(tpl, kind) } });
    else onCreate({ plugin, kind: what, name: tgt, applied: false, content: { fields: [] } });
  };

  return (
    <Dialog
      title={what === "schemas" ? "New table" : "New patch"}
      description="Starts as a draft in your browser. Nothing is written until you review and apply it."
      icon={<FilePlus2 size={16} />}
      onClose={onClose}
      size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={create}>{what === "schemas" ? "Create table" : "Create patch"}</Button></>}
    >
      <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <div className="flex flex-col gap-1.5">
          <Segmented label="What to create" value={what} onChange={setWhat} items={[{ value: "schemas", label: "New table" }, { value: "patches", label: "Patch a table" }]} />
          {what === "patches" && <p className="text-[12.5px] text-text-faint">A patch adds fields to a table that another plugin owns. The fields stay with the plugin you pick.</p>}
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,11rem)_1fr]">
          <Field label="Plugin" htmlFor="nf-plugin" hint={what === "patches" ? "Owns the new columns." : "Owns the table."}>
            <Select id="nf-plugin" value={plugin} onChange={(e) => setPlugin(e.target.value)}>
              {plugins.map((p) => <option key={p}>{p}</option>)}
            </Select>
          </Field>
          {what === "schemas" ? (
            <Field
              label="Name"
              htmlFor="nf-name"
              error={error}
              hint={stem && !error ? <span className="break-all font-mono text-[12px]">{plugin}/schemas/{stem}.json → table {plugin}.{table}</span> : kind === "system" ? "Like _settings. Words are joined with _." : "Like LeavePolicy. Spaces are fine: Leave policy works too."}
            >
              <Input id="nf-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "system" ? "_settings" : "LeavePolicy"} invalid={!!error} autoComplete="off" spellCheck={false} />
            </Field>
          ) : (
            <Field label="Table to add fields to" htmlFor="nf-target" error={error}>
              <Select id="nf-target" value={tgt} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((t) => <option key={`${t.plugin}/${t.name}`} value={t.name}>{t.name} ({t.plugin})</option>)}
              </Select>
            </Field>
          )}
        </div>

        {what === "schemas" ? (
          <>
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Kind of table</p>
              <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Kind of table">
                {KINDS.map((k) => (
                  <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)} className={cn("flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors sm:flex-col sm:items-start sm:gap-2", kind === k.id ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
                    <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md", kind === k.id ? "bg-accent-500/15 text-accent-700 dark:text-accent-300" : "bg-sunken text-text-muted")} aria-hidden="true"><k.icon size={15} /></span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold">{k.label}</span>
                      <span className="block text-[12px] leading-snug text-text-faint">{k.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 rounded-lg bg-sunken px-3 py-2 text-[12.5px] leading-relaxed text-text-muted">{KINDS.find((k) => k.id === kind)!.detail}</p>
            </div>

            <div>
              <p className="mb-1.5 text-[13px] font-medium">Start from</p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Starting fields">
                {templates.map((t) => (
                  <button key={t.id} type="button" role="radio" aria-checked={tpl.id === t.id} onClick={() => setTplId(t.id)} className={cn("flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors", tpl.id === t.id ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
                    <span className="text-[13px] font-semibold">{t.label}</span>
                    <span className="text-[12px] leading-snug text-text-faint">{t.hint}</span>
                    <span className="flex flex-wrap gap-1">{startingFields(t, kind).map((f) => <span key={f.id} className="flex items-center gap-1 rounded bg-sunken px-1 py-px font-mono text-[11px] text-text-muted"><TypeTile type={f.type} size="sm" />{f.name}</span>)}</span>
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5 text-[13px] hover:bg-hover">
              <span><span className="font-medium">Keep an audit trail</span><span className="block text-[12px] text-text-faint">Records who changed which fields. Shows in the row's History tab.</span></span>
              <Switch checked={audit} onChange={setAudit} label="Audit trail" />
            </label>
          </>
        ) : (
          <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">The patch's columns are added to <span className="font-mono">{tgt ? tableName({ kind: "schemas", name: tgt }) : "the table"}</span> and show up in its Data Browser and Row editor, owned by <span className="font-medium">{plugin}</span>.</p>
        )}
      </form>
    </Dialog>
  );
}
