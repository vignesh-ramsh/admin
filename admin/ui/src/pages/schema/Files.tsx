import { useMemo, useState } from "react";
import { ChevronDown, FileCode2, FilePlus2, Lock, PanelLeftClose, Plus, Puzzle, Rows3 } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { physicalName } from "../../lib/fieldTypes";
import type { SchemaFile } from "../../data/schemaFiles";
import { Button, IconButton } from "../../ui/Button";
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
}

export const STATUS_META: Record<FileStatus, { label: string; dot: string }> = {
  sync: { label: "In sync with the database", dot: "bg-transparent" },
  draft: { label: "Unsaved changes", dot: "bg-warning" },
  unmigrated: { label: "On disk, not migrated", dot: "bg-info" },
  pending: { label: "Saved, but the database is behind it", dot: "bg-info" },
  new: { label: "New — not on disk yet", dot: "bg-success" },
};

export function FileExplorer({ entries, active, onSelect, onNew, onHide, autoFocus }: { entries: FileEntry[]; active: string; onSelect: (key: string) => void; onNew: () => void; onHide?: () => void; autoFocus?: boolean }) {
  const activeKind = entries.find((e) => e.key === active)?.file.kind ?? "schemas";
  const [kind, setKind] = useState<"schemas" | "patches">(activeKind);
  const [q, setQ] = useState("");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const m = new Map<string, FileEntry[]>();
    for (const e of entries) {
      if (e.file.kind !== kind) continue;
      if (t && !e.file.name.toLowerCase().includes(t) && !e.file.plugin.includes(t) && !physicalName(e.file.name).includes(t)) continue;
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
        <IconButton size="xs" label="New file" icon={<Plus size={15} />} onClick={onNew} />
        {onHide && <IconButton size="xs" label="Hide files ( [ )" icon={<PanelLeftClose size={15} />} onClick={onHide} />}
      </div>
      <div className="flex flex-col gap-2 px-3">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-0.5" role="tablist">
          {(["schemas", "patches"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("h-7 rounded-md text-[12.5px] font-medium capitalize max-lg:h-9", kind === k ? "bg-surface text-text shadow-card" : "text-text-muted hover:text-text")}>
              {k} <span className="text-text-faint">{count(k)}</span>
            </button>
          ))}
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Find a file…" autoFocus={autoFocus} />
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
      <div className="border-t border-border p-2">
        <Button variant="ghost" className="w-full justify-start" icon={<FilePlus2 size={14} />} onClick={onNew}>New schema or patch</Button>
      </div>
    </div>
  );
}

/* ================= New file ================= */

const fld = (n: number, name: string, type: string, extra: Partial<SchemaField> = {}): SchemaField => ({ id: "AA" + String(n).padStart(2, "0"), name, type, ...extra });

const TEMPLATES: { id: string; label: string; hint: string; fields: SchemaField[] }[] = [
  { id: "blank", label: "Blank", hint: "One unique name to start from.", fields: [fld(1, "name", "STRING", { length: 140, required: true, unique: true })] },
  { id: "lookup", label: "Lookup", hint: "Code, label, active — for picklists other tables reference.", fields: [fld(1, "code", "STRING", { length: 40, required: true, unique: true }), fld(2, "label", "STRING", { length: 140, required: true }), fld(3, "is_active", "BOOLEAN", { default: true })] },
  { id: "person", label: "Person", hint: "Name, unique email, phone, birthday.", fields: [fld(1, "full_name", "STRING", { length: 140, required: true }), fld(2, "email", "EMAIL", { length: 254, required: true, unique: true }), fld(3, "phone", "PHONE", { length: 32 }), fld(4, "date_of_birth", "DATE")] },
  { id: "txn", label: "Transaction", hint: "Reference, date, amount, status, notes.", fields: [fld(1, "reference", "STRING", { length: 40, required: true, unique: true }), fld(2, "posted_on", "DATE", { required: true }), fld(3, "amount", "DECIMAL", { precision: 12, scale: 2, required: true }), fld(4, "status", "SELECT", { length: 20, options: ["Draft", "Posted", "Void"], default: "Draft" }), fld(5, "notes", "TEXT", { list: false })] },
];

export function NewFileDialog({ files, plugins, defaultPlugin, onClose, onCreate }: { files: SchemaFile[]; /** Plugins a file can be created for. */ plugins: string[]; defaultPlugin: string; onClose: () => void; onCreate: (f: SchemaFile) => void }) {
  const [kind, setKind] = useState<"schemas" | "patches">("schemas");
  const [name, setName] = useState("");
  const [plugin, setPlugin] = useState(plugins.includes(defaultPlugin) ? defaultPlugin : plugins[0] ?? "");
  const [tpl, setTpl] = useState("blank");
  const [child, setChild] = useState(false);
  const [audit, setAudit] = useState(false);
  const targets = files.filter((f) => f.kind === "schemas" && !f.readOnly && f.plugin !== plugin);
  const [target, setTarget] = useState("");
  const tgt = target || targets[0]?.name || "";

  const stem = name.replace(/[^A-Za-z0-9]/g, "").replace(/^[a-z]/, (c) => c.toUpperCase());
  const error =
    kind === "schemas"
      ? !stem ? null : !/^[A-Z]/.test(stem) ? "Start with a letter." : files.some((f) => f.kind === "schemas" && f.name === stem) ? `${stem} already exists in ${files.find((f) => f.kind === "schemas" && f.name === stem)?.plugin}.` : null
      : files.some((f) => f.kind === "patches" && f.plugin === plugin && f.name === tgt) ? `${plugin} already patches ${tgt}.` : null;
  const ok = kind === "schemas" ? !!stem && !error : !!tgt && !error;

  const create = () => {
    if (!ok) return;
    if (kind === "schemas") {
      const t = TEMPLATES.find((x) => x.id === tpl)!;
      onCreate({ plugin, kind, name: stem, applied: false, content: { system: false, audit, child, fields: child ? t.fields.map((f) => ({ ...f, unique: false })) : t.fields.map((f) => ({ ...f })) } });
    } else onCreate({ plugin, kind, name: tgt, applied: false, content: { fields: [] } });
  };

  return (
    <Dialog
      title="New schema file"
      description="It stays a draft in your browser until you review and apply it."
      icon={<FilePlus2 size={16} />}
      onClose={onClose}
      size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={create}>Create {kind === "schemas" ? "schema" : "patch"}</Button></>}
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); create(); }}>
        <Segmented label="Kind" value={kind} onChange={setKind} items={[{ value: "schemas", label: "Schema — a new table" }, { value: "patches", label: "Patch — add to a table" }]} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Plugin" htmlFor="nf-plugin" hint={kind === "patches" ? "The plugin that owns the new columns." : undefined}>
            <Select id="nf-plugin" value={plugin} onChange={(e) => setPlugin(e.target.value)}>
              {plugins.map((p) => <option key={p}>{p}</option>)}
            </Select>
          </Field>
          {kind === "schemas" ? (
            <Field label="Name" htmlFor="nf-name" error={error} hint={stem && !error ? <>Table <span className="font-mono">{plugin}.{physicalName(stem)}</span></> : "PascalCase, like LeavePolicy."}>
              <Input id="nf-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="LeavePolicy" invalid={!!error} autoComplete="off" spellCheck={false} />
            </Field>
          ) : (
            <Field label="Table to patch" htmlFor="nf-target" error={error}>
              <Select id="nf-target" value={tgt} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((t) => <option key={t.name} value={t.name}>{t.name} ({t.plugin})</option>)}
              </Select>
            </Field>
          )}
        </div>
        {kind === "schemas" ? (
          <>
            <div>
              <p className="mb-1.5 text-[13px] font-medium">Start from</p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Template">
                {TEMPLATES.map((t) => (
                  <button key={t.id} type="button" role="radio" aria-checked={tpl === t.id} onClick={() => setTpl(t.id)} className={cn("flex flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors", tpl === t.id ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
                    <span className="text-[13px] font-semibold">{t.label}</span>
                    <span className="text-[12px] leading-snug text-text-faint">{t.hint}</span>
                    <span className="flex flex-wrap gap-1">{t.fields.map((f) => <span key={f.id} className="flex items-center gap-1 rounded bg-sunken px-1 py-px font-mono text-[11px] text-text-muted"><TypeTile type={f.type} size="sm" />{f.name}</span>)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <label className="flex items-center justify-between gap-3 text-[13px]"><span><span className="font-medium">Child table</span><span className="block text-[12px] text-text-faint">Rows live inside a parent's Child table field.</span></span><Switch checked={child} onChange={setChild} label="Child table" /></label>
              <label className="flex items-center justify-between gap-3 text-[13px]"><span><span className="font-medium">Audit trail</span><span className="block text-[12px] text-text-faint">Keep who changed what, with before and after values.</span></span><Switch checked={audit} onChange={setAudit} label="Audit trail" /></label>
            </div>
          </>
        ) : (
          <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">The patch's columns are added to <span className="font-mono">{physicalName(tgt)}</span> and show up in its Data Browser and Row editor, owned by <span className="font-medium">{plugin}</span>.</p>
        )}
      </form>
    </Dialog>
  );
}
