import { useEffect, useMemo, useRef } from "react";
import { CircleAlert, FileCode2, Loader2, Lock, Pin, PinOff, Rows3, SearchX, Table2 } from "lucide-react";
import { loadError } from "@/api/errors";
import { formatNumber } from "../../lib/format";
import { isEditableTarget, useLocalState, useSessionState } from "../../lib/hooks";
import { cn } from "../../lib/cn";
import { useWorkspace } from "../../data/workspace";
import { useTableList, type TableListItem } from "../../data/tables";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { SearchInput, Select } from "../../ui/Inputs";
import { DataTable, EmptyState, FilterPills, PageFrame, Toolbar, type Col } from "../kit";

export type Scope = "all" | "parent" | "child" | "system";

export const inScope = (t: TableListItem, scope: Scope) =>
  scope === "all" || (scope === "parent" ? !t.child && !t.system : scope === "child" ? t.child : t.system);
export const matchesTable = (t: TableListItem, q: string) => {
  const s = q.trim().toLowerCase();
  return !s || t.table.includes(s) || t.stem.toLowerCase().includes(s) || t.plugin.includes(s);
};

const dash = <span className="text-text-faint">—</span>;

/** What the Data Browser opens on: every table, pinned ones first. */
export function TableList() {
  const { openTable, go } = useWorkspace();
  const list = useTableList();
  const [pinned, setPinned] = useLocalState<string[]>("arc-admin-pins", []);
  // Kept for the browser tab, so coming back from a table finds the list as it was left.
  const [f, setF] = useSessionState<{ q: string; scope: Scope; plugin: string }>("arc-admin-table-list", { q: "", scope: "all", plugin: "" });
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, []);

  const plugins = useMemo(() => [...new Set(list.items.map((t) => t.plugin))].sort(), [list.items]);
  // A remembered plugin that is gone would leave an empty list with no visible reason.
  const plugin = plugins.includes(f.plugin) ? f.plugin : "";
  const found = list.items.filter((t) => matchesTable(t, f.q) && (!plugin || t.plugin === plugin));
  const shown = found.filter((t) => inScope(t, f.scope));
  const rows = [...shown.filter((t) => pinned.includes(t.table)), ...shown.filter((t) => !pinned.includes(t.table))];
  const count = (s: Scope) => found.filter((t) => inScope(t, s)).length;
  const togglePin = (t: string) => setPinned((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  const by = (get: (t: TableListItem) => string) => (a: TableListItem, b: TableListItem) => get(a).localeCompare(get(b));
  const cols: Col<TableListItem>[] = [
    {
      key: "table", header: "Table", sort: by((t) => t.stem),
      cell: (t) => (
        <span className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-active text-text-muted">{t.child ? <Rows3 size={14} /> : t.system ? <Lock size={13} /> : <Table2 size={14} />}</span>
          <span className="truncate font-medium">{t.stem}</span>
          {t.table !== t.stem && <span className="truncate font-mono text-[12px] text-text-faint max-xl:hidden">{t.table}</span>}
        </span>
      ),
    },
    { key: "plugin", header: "Plugin", sort: by((t) => t.plugin), cell: (t) => <span className="text-text-muted">{t.plugin}</span> },
    { key: "kind", header: "Kind", hide: "md", sort: by((t) => (t.child ? "child" : t.system ? "system" : "parent")), cell: (t) => (t.child ? <Badge tone="info">Child</Badge> : t.system ? <Badge>System</Badge> : <Badge tone="accent">Parent</Badge>) },
    { key: "used", header: "Used in", hide: "xl", cell: (t) => (t.parentTables.length ? <span className="text-text-muted">{t.parentTables.map((p) => list.items.find((x) => x.table === p)?.stem ?? p).join(", ")}</span> : dash) },
    {
      key: "notes", header: "Notes",
      cell: (t) => (t.audit || t.readOnly || !t.applied ? (
        <span className="flex flex-wrap gap-1">
          {t.audit && <Badge tone="accent">audited</Badge>}
          {t.readOnly && <Badge><Lock size={10} /> read-only</Badge>}
          {!t.applied && <Badge tone="warning" dot>not migrated</Badge>}
        </span>
      ) : dash),
    },
    {
      key: "pin", header: "Pin", className: "w-16",
      cell: (t) => {
        const on = pinned.includes(t.table);
        return <IconButton size="xs" label={on ? `Unpin ${t.stem}` : `Pin ${t.stem}`} icon={on ? <PinOff size={13} /> : <Pin size={13} />} pressed={on} aria-pressed={on} onClick={() => togglePin(t.table)} className={cn(!on && "text-text-faint")} />;
      },
    },
  ];

  return (
    <PageFrame title="Data Browser" description="Every table on this site. Open one to browse, filter and edit its rows.">
      {list.error ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the tables" action={<Button onClick={() => list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.loading ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading tables…</p>
      ) : !list.items.length ? (
        <EmptyState icon={<Table2 size={20} />} title="No tables yet" action={<Button variant="primary" icon={<FileCode2 size={14} />} onClick={() => go("schema")}>Open Schema Builder</Button>}>A table shows up here once a schema has been migrated. Create one in the Schema Builder, then apply it.</EmptyState>
      ) : (
        <>
          <Toolbar
            active={plugin ? 1 : 0}
            onClear={() => setF({ ...f, plugin: "" })}
            search={<SearchInput inputRef={searchRef} value={f.q} onChange={(q) => setF({ ...f, q })} placeholder="Find a table…" kbd="/" className="w-72" />}
            pills={<FilterPills label="Table kind" value={f.scope} onChange={(scope) => setF({ ...f, scope })} items={[
              { value: "all", label: "All", count: count("all") },
              { value: "parent", label: "Parent", count: count("parent") },
              { value: "child", label: "Child", count: count("child") },
              { value: "system", label: "System", count: count("system") },
            ]} />}
            filters={<Select value={plugin} onChange={(e) => setF({ ...f, plugin: e.target.value })} aria-label="Plugin" className="!w-auto">
              <option value="">Any plugin</option>
              {plugins.map((p) => <option key={p}>{p}</option>)}
            </Select>}
            right={<span className="tnum">{formatNumber(rows.length)}{rows.length !== list.items.length ? ` of ${formatNumber(list.items.length)}` : ""}</span>}
          />
          <DataTable
            label="Tables"
            rows={rows}
            cols={cols}
            rowKey={(t) => t.table}
            onOpen={(t) => openTable(t.table)}
            card={(t) => (
              <span className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-active text-text-muted">{t.child ? <Rows3 size={16} /> : t.system ? <Lock size={15} /> : <Table2 size={16} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[14px] font-medium"><span className="truncate">{t.stem}</span>{pinned.includes(t.table) && <Pin size={12} className="shrink-0 text-text-faint" aria-label="Pinned" />}</span>
                  <span className="block truncate text-[12.5px] text-text-faint">{t.plugin} · <span className="font-mono">{t.table}</span></span>
                </span>
                {!t.applied ? <Badge tone="warning" dot>not migrated</Badge> : t.readOnly ? <Badge><Lock size={10} /> read-only</Badge> : t.child ? <Badge tone="info">Child</Badge> : t.system ? <Badge>System</Badge> : null}
              </span>
            )}
            empty={<EmptyState icon={<SearchX size={20} />} title="No tables match" action={<Button onClick={() => setF({ q: "", scope: "all", plugin: "" })}>Clear filters</Button>}>Try another name, or clear the kind and plugin filters.</EmptyState>}
          />
        </>
      )}
    </PageFrame>
  );
}
