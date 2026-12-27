import { useEffect, useMemo, useRef } from "react";
import { FileCode2, FilePlus2, Lock, Puzzle, Rows3, SearchX } from "lucide-react";
import { formatNumber, plural } from "../../lib/format";
import { isEditableTarget, useSessionState } from "../../lib/hooks";
import { tableName } from "../../data/schemaFiles";
import { Badge } from "../../ui/Badge";
import { Button } from "../../ui/Button";
import { SearchInput, Select } from "../../ui/Inputs";
import { DataTable, EmptyState, FilterPills, PageFrame, Toolbar, type Col } from "../kit";
import { matchesFile, STATUS_META, type FileEntry } from "./Files";

type Show = "schemas" | "patches" | "pending";

const inShow = (e: FileEntry, show: Show) => (show === "pending" ? e.status !== "sync" : e.file.kind === show);

function StatusCell({ e }: { e: FileEntry }) {
  if (e.status === "sync") return <span className="text-text-faint">In sync</span>;
  return (
    <Badge tone={e.status === "draft" ? "warning" : e.status === "new" ? "success" : "info"} title={STATUS_META[e.status].label}>
      {e.status === "draft" ? (e.changes ? plural(e.changes, "unsaved change") : "unsaved changes") : e.status === "new" ? "new, not on disk" : e.status === "unmigrated" ? "not migrated" : "pending"}
    </Badge>
  );
}

/** What the Schema Builder opens on: every schema file and patch, those with something waiting first. */
export function FileList({ entries, missing, onSelect, onNew }: { entries: FileEntry[]; /** The address bar named a file that does not exist. */ missing: string | null; onSelect: (key: string) => void; onNew: () => void }) {
  // Kept for the browser tab, so coming back from a file finds the list as it was left.
  const [f, setF] = useSessionState<{ q: string; show: Show; plugin: string }>("arc-admin-file-list", { q: "", show: "schemas", plugin: "" });
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "/") { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === "n") { e.preventDefault(); onNew(); }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const plugins = useMemo(() => [...new Set(entries.map((e) => e.file.plugin))].sort(), [entries]);
  const plugin = plugins.includes(f.plugin) ? f.plugin : "";
  const found = entries.filter((e) => matchesFile(e, f.q) && (!plugin || e.file.plugin === plugin));
  const shown = found.filter((e) => inShow(e, f.show));
  const rows = [...shown].sort((a, b) => Number(a.status === "sync") - Number(b.status === "sync") || a.file.plugin.localeCompare(b.file.plugin));
  const count = (s: Show) => found.filter((e) => inShow(e, s)).length;
  const total = entries.filter((e) => inShow(e, f.show)).length;

  const by = (get: (e: FileEntry) => string) => (a: FileEntry, b: FileEntry) => get(a).localeCompare(get(b));
  const kindOf = (e: FileEntry) => (e.file.kind === "patches" ? "Patch" : e.file.content.child ? "Child" : e.file.content.system ? "System" : "Parent");
  const cols: Col<FileEntry>[] = [
    {
      key: "file", header: "File", sort: by((e) => e.file.name),
      cell: (e) => {
        const Icon = e.file.readOnly ? Lock : e.file.kind === "patches" ? Puzzle : e.file.content.child ? Rows3 : FileCode2;
        return (
          <span className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-active text-text-muted"><Icon size={14} /></span>
            <span className="truncate font-medium">{e.file.name}</span>
            {e.file.kind === "patches"
              ? e.target ? <span className="truncate text-[12px] text-text-faint">→ {e.target}</span> : <Badge tone="warning" title="No schema file for this table is loaded">target missing</Badge>
              : tableName(e.file) !== e.file.name && <span className="truncate font-mono text-[12px] text-text-faint max-xl:hidden">{tableName(e.file)}</span>}
          </span>
        );
      },
    },
    { key: "plugin", header: "Plugin", sort: by((e) => e.file.plugin), cell: (e) => <span className="text-text-muted">{e.file.plugin}</span> },
    { key: "type", header: "Type", hide: "md", sort: by(kindOf), cell: (e) => { const k = kindOf(e); return <Badge tone={k === "Parent" ? "accent" : k === "System" ? "neutral" : "info"}>{k}</Badge>; } },
    { key: "fields", header: "Fields", hide: "lg", sort: (a, b) => a.file.content.fields.length - b.file.content.fields.length, cell: (e) => <span className="tnum text-text-muted">{e.file.content.fields.length}</span> },
    { key: "audit", header: "Audit Trail", hide: "md", sort: by((e) => String(!!e.file.content.audit)), cell: (e) => (e.file.kind === "patches" ? <span className="text-text-faint">—</span> : e.file.content.audit ? <Badge tone="accent">True</Badge> : <span className="text-text-faint">False</span>) },
    { key: "status", header: "Status", cell: (e) => <StatusCell e={e} /> },
  ];
  const filtered = !!f.q || !!plugin;

  return (
    <PageFrame
      title="Schema Builder"
      description="The files that declare each table. Open one to change its fields, indexes and layout."
      actions={<Button variant="primary" icon={<FilePlus2 size={14} />} kbd="N" onClick={onNew}>New</Button>}
      lead={missing && <p role="status" className="rounded-lg bg-warning-bg px-3 py-2 text-[13px] text-warning">There is no schema file called “{missing}”. It may have been renamed or deleted.</p>}
    >
      <Toolbar
        active={plugin ? 1 : 0}
        onClear={() => setF({ ...f, plugin: "" })}
        search={<SearchInput inputRef={searchRef} value={f.q} onChange={(q) => setF({ ...f, q })} placeholder="Find a file…" kbd="/" className="w-72" />}
        pills={<FilterPills label="Show" value={f.show} onChange={(show) => setF({ ...f, show })} items={[
          { value: "schemas", label: "Schemas", count: count("schemas") },
          { value: "patches", label: "Patches", count: count("patches") },
          { value: "pending", label: "Pending", count: count("pending"), tone: "warning" },
        ]} />}
        filters={<Select value={plugin} onChange={(e) => setF({ ...f, plugin: e.target.value })} aria-label="Plugin" className="!w-auto">
          <option value="">Any plugin</option>
          {plugins.map((p) => <option key={p}>{p}</option>)}
        </Select>}
        right={<span className="tnum">{formatNumber(rows.length)}{rows.length !== total ? ` of ${formatNumber(total)}` : ""}</span>}
      />
      <DataTable
        compact
        label="Schema files"
        rows={rows}
        cols={cols}
        rowKey={(e) => e.key}
        onOpen={(e) => onSelect(e.key)}
        card={(e) => (
          <span className="flex items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-active text-text-muted">{e.file.readOnly ? <Lock size={15} /> : e.file.kind === "patches" ? <Puzzle size={16} /> : e.file.content.child ? <Rows3 size={16} /> : <FileCode2 size={16} />}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{e.file.name}</span>
              <span className="block truncate text-[12.5px] text-text-faint">{e.file.plugin}{e.file.kind === "patches" ? ` → ${e.target ?? "target missing"}` : ""} · {plural(e.file.content.fields.length, "field")}</span>
            </span>
            {e.status !== "sync" && <StatusCell e={e} />}
          </span>
        )}
        empty={filtered
          ? <EmptyState icon={<SearchX size={20} />} title="No files match" action={<Button onClick={() => setF({ ...f, q: "", plugin: "" })}>Clear filters</Button>}>Try another name, or clear the plugin filter.</EmptyState>
          : f.show === "pending" ? <EmptyState icon={<FileCode2 size={20} />} title="Nothing pending">Every file matches the database.</EmptyState>
          : f.show === "patches" ? <EmptyState icon={<Puzzle size={20} />} title="No patches">A patch adds fields to another plugin's table.</EmptyState>
          : <EmptyState icon={<FileCode2 size={20} />} title="No schema files yet">A schema file declares one table. Create one to start.</EmptyState>}
      />
    </PageFrame>
  );
}
