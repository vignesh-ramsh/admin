import { useMemo } from "react";
import { ChevronDown, Columns2, Folder, Heading, Lock, Puzzle } from "lucide-react";
import type { LayoutEntry, SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { typeSummary } from "../../lib/fieldTypes";
import { addPatchTabs, ADDONS_TAB, type LaidTab, type PatchLayout } from "../../lib/layout";
import { fileKey, type SchemaFile } from "../../data/schemaFiles";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { TypeTile } from "./FieldList";
import { deriveRows } from "./rows";

/* What other plugins' patches add to a table, shown on the table's own file: read-only in the Fields tab, and one
   block per patch in the Patches tab, which opens the patch itself to change it. The placement rules are
   lib/layout's (a patch's own tab, or the shared Addons tab). */

/** A patch file as the layout code reads it: the fields it adds and its own breaks, in file order. */
export function patchLayoutOf(p: SchemaFile): PatchLayout {
  const layout: LayoutEntry[] = [];
  for (const r of deriveRows(p.content.fields)) layout.push(r.kind === "break" ? r.brk : { field: r.field.name });
  return { plugin: p.plugin, fields: p.content.fields.map((f) => f.name), layout };
}

/** The patches on a table, by the owner's file: other plugins' patch files with the same table name. */
export function patchesOn(owner: SchemaFile, all: SchemaFile[]): SchemaFile[] {
  return all.filter((f) => f.kind === "patches" && f.name === owner.name && f.plugin !== owner.plugin).sort((a, b) => a.plugin.localeCompare(b.plugin));
}

/** Names this file's table already has from OTHER files (the owner's and the other patches'), with who declared each. */
export function declaredElsewhere(file: SchemaFile, all: SchemaFile[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of all) {
    if (f === file || f.name !== file.name || (f.plugin === file.plugin && f.kind === file.kind)) continue;
    for (const x of f.content.fields) if (!out.has(x.name)) out.set(x.name, f.plugin);
  }
  return out;
}

interface Located {
  field: SchemaField;
  plugin: string;
  also: string[];
}

function Section({ label, plugin }: { label: string; plugin?: string }) {
  return (
    <div className="mb-1 mt-2.5 flex items-center gap-2 pl-1 text-[12.5px] text-text-muted">
      <Heading size={13} className="text-layout-section" />
      <span className="font-medium text-text">{label || "Untitled card"}</span>
      {plugin && label !== plugin && <Badge tone="info">{plugin}</Badge>}
    </div>
  );
}

function LockedRow({ at, onEdit }: { at: Located; onEdit?: () => void }) {
  const { field, plugin, also } = at;
  return (
    <li className="flex items-center gap-2.5 rounded-lg border border-border bg-sunken/60 py-1.5 pl-2.5 pr-2">
      <Lock size={13} className="shrink-0 text-text-faint" aria-hidden="true" />
      <TypeTile type={field.type} size="sm" />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[13.5px] font-medium">
          <span className="font-mono">{field.name}</span>
          {field.required && <span className="ml-1 text-danger">*</span>}
          {also.length > 0 && <Badge tone="danger" className="ml-2" title="Two files declare a field with this name on one table">also in {also.join(", ")}</Badge>}
        </p>
        <p className="truncate text-[12px] text-text-faint">{typeSummary(field)}</p>
      </div>
      {field.unique && <Badge tone="success">unique</Badge>}
      <Badge tone="info">{plugin}</Badge>
      {onEdit && <Button size="xs" variant="ghost" onClick={onEdit}>Edit in Patches</Button>}
    </li>
  );
}

/** One merged tab: its header, then each section with its fields, locked. */
function TabView({ tab, where, onEdit, own }: { tab: LaidTab; where: Map<string, Located>; onEdit?: (plugin: string) => void; own: Set<string> }) {
  const joins = own.has(tab.label.toLowerCase());
  const plugins = [...new Set(tab.sections.map((s) => s.plugin).filter((p): p is string => !!p))];
  return (
    <div>
      <div className="flex items-center gap-2 rounded-lg bg-sunken px-3 py-1.5 text-[13px] font-semibold">
        {tab.label === ADDONS_TAB ? <Puzzle size={14} className="text-text-faint" /> : <Folder size={14} className="text-layout-tab" />}
        <span>Tab {tab.label}</span>
        {plugins.map((p) => <Badge key={p} tone="info">{p}</Badge>)}
        <span className="ml-auto text-[12px] font-normal text-text-faint">
          {tab.label === ADDONS_TAB ? "patches with no tab break of their own" : joins ? "joins the table's own tab of this name" : "its own tab"}
        </span>
      </div>
      {tab.sections.map((s, si) => (
        <div key={si}>
          <Section label={s.label} plugin={s.plugin} />
          {s.columns.map((col, ci) => (
            <div key={ci}>
              {ci > 0 && <div className="my-1.5 flex items-center gap-2 pl-1 text-[11.5px] text-text-faint"><Columns2 size={12} className="text-layout-column" /> column {ci + 1}</div>}
              <ul className="flex flex-col gap-1.5">
                {col.map((name) => {
                  const at = where.get(name);
                  return at ? <LockedRow key={name} at={at} onEdit={onEdit ? () => onEdit(at.plugin) : undefined} /> : null;
                })}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function locate(patches: SchemaFile[], owner: SchemaFile): Map<string, Located> {
  const where = new Map<string, Located>();
  const count = new Map<string, string[]>();
  for (const f of owner.content.fields) count.set(f.name, [owner.plugin]);
  for (const p of patches) for (const f of p.content.fields) count.set(f.name, [...(count.get(f.name) ?? []), p.plugin]);
  for (const p of patches) {
    for (const f of p.content.fields) {
      if (!where.has(f.name)) where.set(f.name, { field: f, plugin: p.plugin, also: (count.get(f.name) ?? []).filter((x) => x !== p.plugin) });
    }
  }
  return where;
}

/** The table's tabs from other plugins' patches, read-only. `ownTabs` are the table's own tab labels. */
export function PatchedFields({ owner, patches, onEdit }: { owner: SchemaFile; patches: SchemaFile[]; onEdit: (plugin: string) => void }) {
  const tabs = useMemo(() => addPatchTabs([], patches.map(patchLayoutOf)), [patches]);
  const where = useMemo(() => locate(patches, owner), [patches, owner]);
  const own = useMemo(() => new Set(owner.content.fields.flatMap((f) => (f.breaks ?? []).filter((b) => b.break === "tab").map((b) => (b.label ?? "").trim().toLowerCase()))), [owner]);
  if (!tabs.length) return null;
  const count = patches.reduce((n, p) => n + p.content.fields.length, 0);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3" aria-label="Fields from other plugins">
      <header className="flex items-center gap-2 text-[13px]">
        <Lock size={14} className="text-text-faint" aria-hidden="true" />
        <span className="font-medium">{count} {count === 1 ? "field" : "fields"} from other plugins</span>
        <span className="text-text-faint">read-only here, shown after your own tabs in Row Details</span>
      </header>
      {tabs.map((t) => <TabView key={t.label} tab={t} where={where} own={own} onEdit={onEdit} />)}
    </section>
  );
}

/** The Patches tab: one block per plugin that patches this table. */
export function PatchesPanel({ owner, patches, open, onOpen, onEdit }: { owner: SchemaFile; patches: SchemaFile[]; open?: string | null; onOpen: (plugin: string | null) => void; onEdit: (file: SchemaFile) => void }) {
  const where = useMemo(() => locate(patches, owner), [patches, owner]);
  if (!patches.length)
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-2 px-6 py-14 text-center">
        <Puzzle size={22} className="text-text-faint" />
        <p className="text-[14px] font-medium">No plugin patches {owner.name}</p>
        <p className="text-[13px] text-text-muted">A patch is a file in another plugin's patches folder that adds fields to this table. Create one from “New schema or patch”.</p>
      </div>
    );
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-3 sm:p-5">
      <p className="px-1 text-[13px] text-text-muted">Fields other plugins add to {owner.name}. Open a patch to change its fields and where they show; a patch changes only its own fields.</p>
      {patches.map((p) => {
        const expanded = open === p.plugin || patches.length === 1;
        const tabs = addPatchTabs([], [patchLayoutOf(p)]);
        const shown = tabs.map((t) => t.label);
        return (
          <section key={fileKey(p)} className={cn("overflow-hidden rounded-xl border bg-surface", open === p.plugin ? "border-accent-500" : "border-border")}>
            <header className="flex flex-wrap items-center gap-2 bg-sunken px-3 py-2">
              <button type="button" aria-expanded={expanded} onClick={() => onOpen(expanded && patches.length > 1 ? null : p.plugin)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px]">
                <ChevronDown size={14} className={cn("shrink-0 text-text-faint transition-transform", !expanded && "-rotate-90")} />
                <Puzzle size={14} className="shrink-0 text-text-faint" />
                <Badge tone="info">{p.plugin}</Badge>
                <span className="truncate font-mono text-[12.5px]">patches/{p.name}.json</span>
              </button>
              <span className="text-[12px] text-text-faint max-sm:hidden">{p.content.fields.length} {p.content.fields.length === 1 ? "field" : "fields"} · shown in {shown.length ? shown.map((s) => `tab ${s}`).join(", ") : "—"}</span>
              {!p.applied && <Badge tone="info">not migrated</Badge>}
              <Button size="xs" variant="secondary" onClick={() => onEdit(p)}>Edit patch</Button>
            </header>
            {expanded && (
              <div className="flex flex-col gap-3 p-3">
                {tabs.map((t) => <TabView key={t.label} tab={t} where={where} own={new Set()} />)}
                {!tabs.length && <p className="text-[13px] text-text-faint">This patch declares no fields yet.</p>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
