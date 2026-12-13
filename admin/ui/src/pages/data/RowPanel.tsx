import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronUp, Copy, CopyPlus, History, Link2, MoreVertical, Pencil, Rows3, Trash2, X } from "lucide-react";
import type { AuditEntry, Row, SchemaField, TableMeta } from "@/api/types";
import { audit, rows as rowsApi } from "@/api/endpoints";
import { cn } from "../../lib/cn";
import { copyText, isEditableTarget, modalAbove } from "../../lib/hooks";
import { formatDateTime, initials, plainValue, relativeTime, shortId } from "../../lib/format";
import { typeMeta } from "../../lib/fieldTypes";
import type { DataRow } from "../../data/rows";
import { fieldsOf, tableOfStem } from "../../data/refs";
import type { TableInfo } from "../../data/tables";
import { Badge } from "../../ui/Badge";
import { Button, IconButton, Kbd } from "../../ui/Button";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { CellView, coerce, FieldControl, TypeGlyph, validateValue } from "./cells";
import { MaximizeButton, useDetailModal } from "../../ui/Dialog";
import { inboundRefs, titleField } from "./model";
import { rowLayout } from "../../lib/layout";
import { useRef } from "react";

/** "l0", "l1", ...: the table's own layout tabs (lib/layout); then Related and History. */
type Tab = `l${number}` | "related" | "history";

const SYSTEM_COLUMNS = new Set(["parent", "idx", "id", "created_at", "created_by", "updated_at", "updated_by"]);

/** Under the title: who created and last changed the row, when (exact time on hover). The id sits above
 *  the title, so the server-set fields are never shown twice. */
function SystemInfo({ row }: { row: DataRow }) {
  const part = (verb: string, at: unknown, by: unknown) =>
    at ? (
      <span title={formatDateTime(String(at))}>
        {verb} {relativeTime(String(at))}
        {by ? <> by <span className="text-text-muted">{String(by)}</span></> : null}
      </span>
    ) : null;
  const created = part("Created", row.created_at, row.created_by);
  const changed = String(row.updated_at ?? "") !== String(row.created_at ?? "") || row.updated_by !== row.created_by ? part("updated", row.updated_at, row.updated_by) : null;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-text-faint">
      {created ?? <span>Created —</span>}
      {changed && <><span aria-hidden="true">·</span>{changed}</>}
    </p>
  );
}

/** Related / History: icon tabs at the right end of the tab bar. Clicking the open one goes back to the first tab. */
function ExtraTab({ icon, label, count, active, onClick }: { icon: React.ReactNode; label: string; count?: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      aria-label={count !== undefined ? `${label} (${count})` : label}
      title={label}
      onClick={onClick}
      className={cn(
        "relative flex h-9 items-center gap-1 rounded-md px-2 text-[12px] font-medium tnum transition-colors max-sm:h-11",
        active ? "text-accent-600 dark:text-accent-300" : "text-text-faint hover:bg-hover hover:text-text",
      )}
    >
      {icon}
      {count !== undefined && count > 0 && <span>{count}</span>}
      {active && <span className="absolute inset-x-1.5 -bottom-[5px] h-0.5 rounded-full bg-accent-action" />}
    </button>
  );
}

/** One audit entry as a created/changed line with its field-by-field diff. The server sends only the fields
 *  that changed (a hidden one as ****, before and after), so every field listed is one: nothing is compared here. */
function describeAudit(e: AuditEntry) {
  const before = e.changes.before ?? {};
  const after = e.changes.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !SYSTEM_COLUMNS.has(k));
  return { id: e.id, by: e.changed_by ?? "system", at: e.changed_at, created: e.changes.before === null && !e.changes.event, event: e.changes.event ?? null, changes: keys.map((field) => ({ field, before: before[field], after: after[field] })) };
}

function cleanRow(r: Row) {
  return Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("__")));
}

export function RowPanel({
  table,
  tables,
  row,
  isNew,
  seed,
  order,
  onClose,
  onDirty,
  onNavigate,
  onSave,
  onDuplicate,
  onDelete,
  onOpenFiltered,
  onEditSchema,
}: {
  table: TableInfo;
  tables: TableMeta[];
  row: DataRow | null;
  isNew: boolean;
  /** Values a new row starts with (a duplicate). */
  seed?: Row | null;
  order: string[];
  onClose: () => void;
  onDirty: (n: number) => void;
  onNavigate: (id: string) => void;
  /** Resolves false when the server refused, so the form stays open with the edits. */
  onSave: (values: Row, opts: { another?: boolean }) => Promise<boolean>;
  onDuplicate: (values: Row) => void;
  onDelete: (id: string) => void;
  onOpenFiltered: (table: string, field: string, id: string) => void;
  onEditSchema: () => void;
}) {
  const toast = useToast();
  const fields = useMemo(() => table.fields.filter((f) => f.type !== "TABLE" && f.type !== "UUID"), [table.fields]);
  const childFields = table.fields.filter((f) => f.type === "TABLE");
  // Tabs → cards → columns, from the schema file's layout breaks (or its older groups).
  const laid = useMemo(() => rowLayout(fields, table.layout), [fields, table.layout]);
  const initial = useMemo<Record<string, unknown>>(() => {
    if (row) return { ...row };
    return { ...Object.fromEntries(fields.map((f) => [f.name, f.default ?? (f.type === "BOOLEAN" ? false : null)])), ...(seed ?? {}) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id, row?.updated_at, isNew, table.table, seed]);
  const [values, setValues] = useState<Record<string, unknown>>(initial);
  const [tried, setTried] = useState(false);
  const [tab, setTab] = useState<Tab>("l0");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [shake, setShake] = useState(0);
  // Existing rows open as a read-only preview; Edit turns the same pop-up into the form.
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  const editing = mode === "edit";
  const maximized = !!useDetailModal()?.maximized;
  const canEdit = !table.readOnly;

  useEffect(() => {
    setValues(initial);
    setTried(false);
    if (isNew) setTab("l0");
    setMode(isNew ? "edit" : "view");
  }, [initial, isNew]);

  const norm = (v: unknown) => JSON.stringify(v === "" || v === undefined ? null : v);
  // Both sides go through coerce: a DECIMAL can arrive as "250000.00" and must not count as edited.
  const dirty = fields.filter((f) => norm(coerce(f, values[f.name])) !== norm(coerce(f, initial[f.name])));
  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of fields) {
      const e = validateValue(f, coerce(f, values[f.name]));
      if (e) out[f.name] = e;
    }
    return out;
  }, [values, fields]);
  const errorCount = Object.keys(errors).length;

  const idx = row ? order.indexOf(row.id) : -1;
  const prev = idx > 0 ? order[idx - 1] : null;
  const next = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null;

  const save = async (another = false) => {
    setTried(true);
    if (errorCount) {
      setShake((n) => n + 1);
      // Open the tab and the card that hold the first problem, then put the cursor in it.
      const first = Object.keys(errors)[0];
      const ti = laid.findIndex((t) => t.sections.some((x) => x.columns.flat().includes(first)));
      if (ti >= 0) {
        setTab(`l${ti}`);
        const si = laid[ti].sections.findIndex((x) => x.columns.flat().includes(first));
        setCollapsed((c) => { const n = new Set(c); n.delete(`${ti}-${si}`); n.add(`open:${ti}-${si}`); return n; });
      }
      requestAnimationFrame(() => requestAnimationFrame(() => { const el = document.getElementById(`rp-${first}`); el?.scrollIntoView({ block: "center" }); el?.focus(); }));
      return;
    }
    // Only the columns the form edits go back; the server keeps the rest.
    const out: Row = { ...(row ? { id: row.id } : {}), ...Object.fromEntries(fields.map((f) => [f.name, coerce(f, values[f.name])])) };
    const ok = await onSave(out, { another });
    if (ok && !isNew) setMode("view");
  };
  const cancelEdit = () => {
    setValues(initial);
    setTried(false);
    setMode("view");
  };
  useEffect(() => {
    onDirty(editing ? dirty.length : 0);
  });
  useEffect(() => () => onDirty(0), [onDirty]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (modalAbove()) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (editing) save();
        return;
      }
      if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "e" && !editing && canEdit && !isNew) { e.preventDefault(); if (!tab.startsWith("l")) setTab("l0"); setMode("edit"); }
      if (e.key === "j" && next && !editing) onNavigate(next);
      if (e.key === "k" && prev && !editing) onNavigate(prev);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const tf = titleField(table);
  const title = isNew ? `New ${table.stem}` : String((tf && plainValue(tf, row?.[tf.name])) || shortId(row?.id));
  const byName = useMemo(() => new Map(fields.map((f) => [f.name, f])), [fields]);

  const rowId = row?.id;
  const inbound = useMemo(() => (rowId ? inboundRefs(table.stem, tables) : []), [rowId, table.stem, tables]);
  // One count per referring table: a one-row page whose `total` is the answer.
  const inboundCounts = useQueries({
    queries: inbound.map((x) => ({
      queryKey: ["row-inbound", x.table.table, x.field, rowId],
      queryFn: () => rowsApi.list({ table: x.table.table, filters: { [x.field]: { eq: rowId } }, limit: 1 }),
      enabled: tab === "related" || !isNew,
      staleTime: 30_000,
    })),
  });
  const children = useQueries({
    queries: childFields.map((cf) => ({
      queryKey: ["row-children", table.table, cf.name, rowId],
      queryFn: async () => {
        const childTable = tableOfStem(cf.target);
        if (!childTable) return null;
        const [childFieldList, page] = await Promise.all([
          fieldsOf(childTable),
          rowsApi.list({ table: childTable, filters: { parent: { eq: rowId } }, order_by: ["idx"], limit: 100, with_total: false }),
        ]);
        return { fields: childFieldList.filter((f) => f.type !== "TABLE" && !SYSTEM_COLUMNS.has(f.name)).slice(0, 6), rows: page.rows };
      },
      enabled: !!rowId,
      staleTime: 30_000,
    })),
  });
  const countOf = (i: number) => inboundCounts[i]?.data?.total ?? 0;
  const capped = (i: number) => !!inboundCounts[i]?.data?.total_capped;
  const relatedCount = inboundCounts.reduce((s, q) => s + (q.data?.total ?? 0), 0) + children.reduce((s, q) => s + (q.data?.rows.length ?? 0), 0);
  const auditQuery = useQuery({
    queryKey: ["row-audit", table.plugin, table.table, rowId],
    queryFn: () => audit.entries(table.plugin, table.table, rowId!),
    enabled: !!rowId && table.audit && tab === "history",
  });
  const trail = useMemo(() => (auditQuery.data?.rows ?? []).map(describeAudit), [auditQuery.data]);

  /** One field read-only; `flow` lets a long text take the whole row of a flowing grid. */
  const viewCell = (f: SchemaField, flow: boolean) => {
    if (!row) return null;
    const wide = f.type === "TEXT" || f.type === "JSON";
    const empty = f.type !== "BOOLEAN" && (row[f.name] === null || row[f.name] === undefined || row[f.name] === "");
    return (
      <div key={f.name} className={cn("flex min-w-0 flex-col gap-1", flow && wide && "@[500px]:col-span-2", flow && wide && maximized && "@[900px]:col-span-3")}>
        <dt className="flex items-center gap-1.5 text-[12px] text-text-faint">
          <TypeGlyph type={f.type} size={11} />
          <span className="font-mono">{f.name}</span>
        </dt>
        <dd className={cn("min-w-0 text-left text-[13.5px]", wide ? "whitespace-pre-wrap break-words" : "truncate", empty && "text-text-faint")}>
          {empty ? "—" : f.type === "BOOLEAN" ? (row[f.name] ? "Yes" : "No") : wide ? plainValue(f, row[f.name]) : <CellView field={f} row={row} />}
        </dd>
      </div>
    );
  };
  /** One field as a form control, with its error once the user has tried to save or touched it. */
  const editCell = (f: SchemaField, flow: boolean) => {
    const err = tried || dirty.includes(f) ? errors[f.name] : undefined;
    const wide = f.type === "TEXT" || f.type === "JSON";
    const changed = dirty.includes(f);
    return (
      <div key={f.name} className={cn("flex min-w-0 flex-col gap-1.5", flow && wide && "@[500px]:col-span-2", flow && wide && maximized && "@[900px]:col-span-3")}>
        <label htmlFor={`rp-${f.name}`} className="flex items-center gap-1.5 text-[12.5px] font-medium text-text-muted">
          <TypeGlyph type={f.type} size={12} />
          <span className="font-mono text-text">{f.name}</span>
          {f.required && <span className="text-danger" aria-label="required">*</span>}
          {changed && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
          <span className="ml-auto truncate text-[12px] font-normal text-text-faint">{f.type === "REFERENCE" ? `→ ${f.target}` : typeMeta(f.type).label}</span>
        </label>
        <FieldControl id={`rp-${f.name}`} field={f} value={values[f.name]} invalid={!!err} onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))} />
        {err && <p className="text-[12px] text-danger">{err}</p>}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface">
      <header className="shrink-0 border-b border-border px-4 pt-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[12px] text-text-faint">
              <span className="font-mono">{table.table}</span>
              {!isNew && row && (
                <>
                  <span>·</span>
                  <button type="button" onClick={() => copyText(row.id).then((ok) => ok && toast.info("Row id copied", row.id))} className="inline-flex items-center gap-1 font-mono hover:text-text" title="Copy row id">
                    {shortId(row.id)} <Copy size={11} />
                  </button>
                </>
              )}
            </p>
            <h2 className="mt-0.5 truncate text-[17px] font-semibold leading-snug text-text">{title}</h2>
          </div>
          <div className="-mr-1.5 flex items-center">
            {!isNew && !editing && (
              <>
                {canEdit && <Button size="sm" icon={<Pencil size={13} />} onClick={() => { if (!tab.startsWith("l")) setTab("l0"); setMode("edit"); }} className="mr-1" kbd="E">Edit</Button>}
                <IconButton label="Previous row (K)" icon={<ChevronUp size={16} />} disabled={!prev} onClick={() => prev && onNavigate(prev)} />
                <IconButton label="Next row (J)" icon={<ChevronDown size={16} />} disabled={!next} onClick={() => next && onNavigate(next)} />
                <IconButton ref={moreBtn} label="Row actions" icon={<MoreVertical size={16} />} onClick={() => setMenu((v) => !v)} />
              </>
            )}
            {editing && !isNew && <Badge tone="warning" className="mr-1">Editing</Badge>}
            <MaximizeButton />
            <IconButton label="Close (Esc)" icon={<X size={16} />} onClick={onClose} />
          </div>
        </div>
        {!isNew && row && <SystemInfo row={row} />}
        <div className="-mx-1 mt-2 flex items-end gap-2">
          <Tabs
            className="min-w-0 flex-1"
            value={tab}
            onChange={setTab}
            items={[
              ...laid.map((t, ti) => {
                const names = t.sections.flatMap((x) => x.columns.flat());
                const bad = tried && names.filter((n) => errors[n]).length;
                const edited = editing && names.some((n) => dirty.some((f) => f.name === n));
                return {
                  value: `l${ti}` as Tab,
                  label: <span className="flex items-center gap-1.5">{t.label}{bad ? <span className="h-1.5 w-1.5 rounded-full bg-danger" title="Needs attention" /> : edited ? <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" /> : null}</span>,
                  count: bad ? `${bad} !` : undefined,
                };
              }),
            ]}
          />
          {!isNew && !editing && (
            <div role="tablist" aria-label="Related rows and history" className="flex shrink-0 items-center gap-0.5 pb-px">
              <ExtraTab icon={<Link2 size={15} />} label="Related" count={relatedCount} active={tab === "related"} onClick={() => setTab(tab === "related" ? "l0" : "related")} />
              <ExtraTab icon={<History size={15} />} label="History" count={table.audit ? trail.length : undefined} active={tab === "history"} onClick={() => setTab(tab === "history" ? "l0" : "history")} />
            </div>
          )}
        </div>
      </header>

      <div className="scrollbar-thin @container min-h-0 flex-1 overflow-y-auto">
        {tab.startsWith("l") && (
          <div className="flex flex-col gap-3 bg-canvas p-3 @[500px]:p-4">
            {(laid[Number(tab.slice(1))] ?? laid[0])?.sections.map((sec, si) => {
              const ti = laid[Number(tab.slice(1))] ? Number(tab.slice(1)) : 0;
              const key = `${ti}-${si}`;
              const isCol = !!sec.label && (collapsed.has(key) || (sec.collapsed && !collapsed.has(`open:${key}`)));
              const toggle = () => setCollapsed((c) => { const n = new Set(c); if (isCol) { n.delete(key); n.add(`open:${key}`); } else { n.add(key); n.delete(`open:${key}`); } return n; });
              const secFields = sec.columns.flat().map((n) => byName.get(n)).filter((f): f is SchemaField => !!f);
              const secDirty = editing ? secFields.filter((f) => dirty.includes(f)).length : 0;
              const explicit = sec.columns.length > 1;
              // One column of fields flows into 1-3 columns by width, as before; column breaks set them exactly.
              const flow = cn("grid grid-cols-1 gap-x-6 gap-y-3.5 @[500px]:grid-cols-2", maximized && "@[900px]:grid-cols-3");
              const cell = (f: SchemaField) => (editing ? editCell(f, !explicit) : row ? viewCell(f, !explicit) : null);
              return (
                <section key={key} className="rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
                  {sec.label && (
                    <button type="button" onClick={toggle} aria-expanded={!isCol} className="flex w-full items-center gap-2 rounded-xl px-4 py-2.5 text-left text-[13px] font-semibold text-text hover:bg-hover">
                      <ChevronDown size={14} className={cn("text-text-faint transition-transform", isCol && "-rotate-90")} />
                      {sec.label}
                      <span className="font-normal text-text-faint">{secFields.length}</span>
                      {secDirty > 0 && <Badge tone="warning" className="ml-auto">{secDirty} edited</Badge>}
                    </button>
                  )}
                  {!isCol && (editing || row) && (
                    explicit ? (
                      <div className={cn("grid grid-cols-1 gap-x-6 gap-y-3.5 px-4 pb-4 @[500px]:grid-cols-(--cols)", !sec.label && "pt-4")} style={{ "--cols": `repeat(${sec.columns.length}, minmax(0, 1fr))` } as React.CSSProperties}>
                        {sec.columns.map((col, ci) => (
                          <div key={ci} className="flex min-w-0 flex-col gap-3.5">
                            {col.map((n) => byName.get(n)).filter((f): f is SchemaField => !!f).map(cell)}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className={cn(flow, "px-4 pb-4", !sec.label && "pt-4")}>{secFields.map(cell)}</div>
                    )
                  )}
                </section>
              );
            })}
          </div>
        )}

        {tab === "related" && row && (
          <div className="flex flex-col gap-5 p-4">
            {childFields.map((cf, i) => {
              const data = children[i]?.data;
              const rows = data?.rows ?? [];
              return (
                <section key={cf.name}>
                  <div className="mb-2 flex items-center gap-2">
                    <Rows3 size={14} className="text-text-faint" />
                    <h3 className="text-[13px] font-semibold"><span className="font-mono">{cf.name}</span></h3>
                    <span className="text-[12.5px] text-text-faint">child table {cf.target} · {children[i]?.isPending ? "loading" : `${rows.length} rows`}</span>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-[12.5px]">
                      <thead className="bg-sunken text-left text-text-muted">
                        <tr>{(data?.fields ?? []).map((f) => <th key={f.name} className="whitespace-nowrap border-b border-border px-2.5 py-1.5 font-mono font-medium">{f.name}</th>)}</tr>
                      </thead>
                      <tbody>
                        {rows.map((c) => (
                          <tr key={String(c.id)} className="border-b border-border last:border-0">
                            {(data?.fields ?? []).map((f) => <td key={f.name} className="whitespace-nowrap px-2.5 py-1.5 text-text-muted">{plainValue(f, c[f.name]) || "—"}</td>)}
                          </tr>
                        ))}
                        {!children[i]?.isPending && rows.length === 0 && <tr><td colSpan={Math.max(1, data?.fields.length ?? 1)} className="px-2.5 py-3 text-text-faint">No rows yet.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
            <section>
              <h3 className="mb-2 text-[13px] font-semibold">Rows that point here</h3>
              {inbound.length === 0 ? (
                <p className="text-[13px] text-text-faint">No other table references {table.stem}.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {inbound.map((x, i) => (
                    <li key={`${x.table.table}.${x.field}`}>
                      <button type="button" disabled={!countOf(i)} onClick={() => onOpenFiltered(x.table.table, x.field, row.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent">
                        <span className="min-w-0 flex-1">
                          <span className="block font-mono text-[13px]">{x.table.table}<span className="text-text-faint">.{x.field}</span></span>
                          <span className="block text-[12px] text-text-faint">{x.table.plugin}</span>
                        </span>
                        <span className="tnum text-[13px] text-text-muted">{inboundCounts[i]?.isPending ? "…" : `${countOf(i)}${capped(i) ? "+" : ""} rows`}</span>
                        {countOf(i) > 0 && <ArrowUpRight size={14} className="text-text-faint" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {tab === "history" && row && (
          <div className="p-4">
            {!table.audit ? (
              <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border-strong p-4">
                <History size={18} className="text-text-faint" />
                <p className="text-[13px] font-medium">Auditing is off for {table.stem}</p>
                <p className="text-[13px] text-text-muted">Turn on Audit in its schema to record who changed what, field by field.</p>
                <Button size="xs" onClick={onEditSchema}>Open schema</Button>
              </div>
            ) : (
              <ol className="relative flex flex-col gap-4 before:absolute before:inset-y-2 before:left-[13px] before:w-px before:bg-border">
                {auditQuery.isPending && <li className="text-[13px] text-text-faint">Loading history…</li>}
                {!auditQuery.isPending && trail.length === 0 && <li className="text-[13px] text-text-faint">No recorded changes.</li>}
                {trail.map((e) => (
                  <li key={e.id} className="relative flex gap-3">
                    <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-[11px] font-semibold text-text-muted">{initials(e.by)}</span>
                    <div className="min-w-0 flex-1 pt-0.5">
                      <p className="text-[13px]">
                        <span className="font-medium">{e.by}</span> <span className="text-text-muted">{e.event ? `${e.event} this row` : e.created ? "created this row" : `changed ${e.changes.length} field${e.changes.length === 1 ? "" : "s"}`}</span>
                        <span className="text-text-faint" title={formatDateTime(e.at)}> · {relativeTime(e.at)}</span>
                      </p>
                      {e.changes.length > 0 && (
                        <ul className="mt-1.5 flex flex-col gap-1 rounded-lg border border-border bg-sunken p-2">
                          {e.changes.map((c) => {
                            const f = table.fields.find((x) => x.name === c.field) ?? ({ name: c.field, type: "STRING" } as SchemaField);
                            return (
                              <li key={c.field} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12.5px]">
                                <span className="font-mono text-text-muted">{c.field}</span>
                                <span className="rounded bg-danger-bg px-1 text-danger line-through decoration-danger/50">{plainValue(f, c.before) || "empty"}</span>
                                <span className="text-text-faint">→</span>
                                <span className="rounded bg-success-bg px-1 text-success">{plainValue(f, c.after) || "empty"}</span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

      </div>

      {editing && (
        <footer key={shake} className={cn("flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-sunken px-4 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))]", shake > 0 && "animate-shake")}>
          <span className="mr-auto flex items-center gap-2 text-[12.5px] text-text-muted">
            {tried && errorCount > 0 ? (
              <span className="text-danger">{errorCount} field{errorCount === 1 ? " needs" : "s need"} attention</span>
            ) : isNew ? (
              "Not saved yet"
            ) : !dirty.length ? (
              "No changes yet"
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-warning" />
                {dirty.length} unsaved change{dirty.length === 1 ? "" : "s"}
              </>
            )}
          </span>
          {isNew ? (
            <>
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button onClick={() => save(true)} className="max-sm:hidden">Create and add another</Button>
              <Button variant="primary" onClick={() => save()} kbd="⌘S">Create</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={cancelEdit}>{dirty.length ? "Discard" : "Cancel"}</Button>
              <Button variant="primary" disabled={!dirty.length} onClick={() => save()} kbd="⌘S">Save</Button>
            </>
          )}
        </footer>
      )}
      {!isNew && !editing && (
        <footer className="flex shrink-0 items-center gap-3 border-t border-border px-4 py-2 text-[12px] text-text-faint max-sm:hidden">
          <span className="flex items-center gap-1"><Kbd>J</Kbd><Kbd>K</Kbd> next / previous</span>
          {canEdit && <span className="flex items-center gap-1"><Kbd>E</Kbd> edit</span>}
          <span className="flex items-center gap-1"><Kbd>M</Kbd> maximize</span>
          <span className="flex items-center gap-1"><Kbd>Esc</Kbd> close</span>
          {row && idx >= 0 && <span className="ml-auto tnum">{idx + 1} of {order.length}</span>}
        </footer>
      )}

      {row && (
        <Popover anchor={moreBtn.current} open={menu} onClose={() => setMenu(false)} placement="bottom-end" width={230} title="Row actions" className="p-1">
          <MenuItem icon={<CopyPlus size={14} />} onSelect={() => { setMenu(false); onDuplicate(cleanRow(row)); }}>Duplicate row</MenuItem>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(JSON.stringify(cleanRow(row), null, 2)).then((ok) => ok && toast.info("Row copied as JSON")); }}>Copy as JSON</MenuItem>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(row.id).then((ok) => ok && toast.info("Row id copied", row.id)); }}>Copy row id</MenuItem>
          <MenuSep />
          <MenuItem icon={<Trash2 size={14} />} danger onSelect={() => { setMenu(false); onDelete(row.id); }}>Delete row</MenuItem>
        </Popover>
      )}
    </div>
  );
}

