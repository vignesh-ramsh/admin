import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronDown, ChevronUp, Copy, CopyPlus, History, Link2, MoreVertical, Trash2, X } from "lucide-react";
import type { AuditEntry, Row, SchemaField, TableMeta } from "@/api/types";
import { audit, rows as rowsApi } from "@/api/endpoints";
import { cn } from "../../lib/cn";
import { copyText, isEditableTarget, modalAbove } from "../../lib/hooks";
import { formatDateTime, initials, plainValue, relativeTime, shortId } from "../../lib/format";
import type { DataRow } from "../../data/rows";
import { useRefLabelVersion } from "../../data/refs";
import type { TableInfo } from "../../data/tables";
import { Badge } from "../../ui/Badge";
import { Button, IconButton, Kbd } from "../../ui/Button";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { CellView, coerce, FormField, OpenLink, TypeBadge, validateValue } from "./cells";
import { parentOwner } from "../../data/parents";
import { FieldDiff } from "./HistoryDiff";
import { MultiFileView } from "./MultiFile";
import { ChildRows } from "./ChildRows";
import { ParentControl } from "./pickers";
import { MaximizeButton, useDetailModal } from "../../ui/Dialog";
import { inboundRefs, isKeyColumn, titleField } from "./model";
import { rowLayout } from "../../lib/layout";
import { stepOf } from "../../lib/neighbour";
import { keepEdits, sameValue } from "../../lib/rowEdits";
import { UnsavedDialog } from "./DataDialogs";
import { useRef } from "react";

/** "l0", "l1", ...: the table's own layout tabs (lib/layout); then Related and History. */
type Tab = `l${number}` | "related" | "history";

const SYSTEM_COLUMNS = new Set(["parent", "id", "created_at", "created_by", "updated_at", "updated_by"]);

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
      {active && <span className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-accent-action" />}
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
  onDiscard,
  onDirty,
  saveRef,
  onNavigate,
  onSave,
  onDuplicate,
  onDelete,
  onOpenFiltered,
  onOpenRef,
  onEditSchema,
  lockedParent,
}: {
  table: TableInfo;
  tables: TableMeta[];
  row: DataRow | null;
  isNew: boolean;
  /** Values a new row starts with (a duplicate). */
  seed?: Row | null;
  order: string[];
  /** Asked to close (outside click, Esc, the X): the parent decides whether unsaved edits get a prompt first. */
  onClose: () => void;
  /** The footer's Discard on a new row: close now, the edits are thrown away. */
  onDiscard: () => void;
  onDirty: (n: number) => void;
  /** Filled in with "save, then close", so the parent's unsaved-changes prompt can save this form. Resolves
   *  false when nothing was saved (a field needs attention, or the server refused). */
  saveRef: { current: (() => Promise<boolean>) | null };
  onNavigate: (id: string) => void;
  /** Resolves false when the server refused, so the form stays open with the edits. `close` asks the parent to
   *  close the panel after saving instead of showing the saved row. */
  onSave: (values: Row, opts: { another?: boolean; close?: boolean }) => Promise<boolean>;
  onDuplicate: (values: Row) => void;
  onDelete: (id: string) => void;
  onOpenFiltered: (table: string, field: string, id: string) => void;
  /** A reference (or a child's parent) asked to be opened: the row it points at. */
  onOpenRef: (table: string, value: string, field?: string) => void;
  onEditSchema: () => void;
  /** A child row opened from its parent's own Row Details: the parent is fixed, so it is shown and not chosen. */
  lockedParent?: boolean;
}) {
  const toast = useToast();
  useRefLabelVersion();
  // What the layout places: every column except a system table's primary key (the row's own id), and the Child
  // table fields, which show their rows in place. `fields` is what the form edits and saves: the columns alone.
  const placed = useMemo(() => table.fields.filter((f) => !isKeyColumn(f)), [table.fields]);
  const fields = useMemo(() => placed.filter((f) => f.type !== "TABLE"), [placed]);
  // A child table's rows belong to a parent row ): one more thing to edit.
  const isChild = table.child;
  const parentField = useMemo(() => table.systemFields.find((f) => f.name === "parent"), [table.systemFields]);
  const parentTables = table.parentTables;
  const formFields = useMemo(() => (isChild ? [...fields, ...[parentField].filter((f): f is SchemaField => !!f)] : fields), [isChild, fields, parentField]);
  // Tabs → cards → columns, from the schema file's layout breaks (or its older groups).
  const laid = useMemo(() => rowLayout(placed, table.layout, table.patches), [placed, table.layout, table.patches]);
  const initial = useMemo<Record<string, unknown>>(() => {
    if (row) return { ...row };
    return { ...Object.fromEntries(formFields.map((f) => [f.name, f.default ?? (f.type === "BOOLEAN" ? false : null)])), ...(seed ?? {}) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.id, row?.updated_at, isNew, table.table, seed]);
  const [values, setValues] = useState<Record<string, unknown>>(initial);
  const [tried, setTried] = useState(false);
  // The slot at the bottom of the pop-up where a Child table draws its delete-confirmation bar.
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>("l0");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const [shake, setShake] = useState(0);
  const maximized = !!useDetailModal()?.maximized;
  const canEdit = !table.readOnly;
  // A row opens as the form at once. Only a table nobody may edit here shows its rows as plain text.
  const editing = isNew || canEdit;
  // Something that leaves this row was asked for while the form holds edits: done once they are saved or discarded.
  const [leave, setLeave] = useState<null | { count: number; go: (saved: Row) => void }>(null);
  const [leaveSaving, setLeaveSaving] = useState(false);

  // Both sides go through coerce: a DECIMAL can arrive as "250000.00" and must not count as edited.
  const same = (f: SchemaField, a: unknown, b: unknown) => sameValue(coerce(f, a), coerce(f, b));
  const shown = useRef(initial);
  const justSaved = useRef(false);
  useEffect(() => {
    const before = shown.current;
    shown.current = initial;
    if (!isNew && !justSaved.current && before.id === initial.id) {
      const byField = new Map(formFields.map((f) => [f.name, f]));
      setValues((cur) => keepEdits([...byField.keys()], cur, before, initial, (n, a, b) => same(byField.get(n)!, a, b)));
      return;
    }
    justSaved.current = false;
    setValues(initial);
    setTried(false);
    if (isNew) setTab("l0");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, isNew]);

  const dirty = formFields.filter((f) => !same(f, values[f.name], initial[f.name]));
  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of formFields) {
      const e = validateValue(f, coerce(f, values[f.name]), isNew);
      if (f.name === "parent") {
        if (!parentTables.length) out[f.name] = "No table has a Child table field for this one yet";
        else if (e) out[f.name] = "Choose the row this belongs to";
      } else if (e) out[f.name] = e;
    }
    return out;
  }, [values, formFields, parentTables.length, isNew]);
  const errorCount = Object.keys(errors).length;

  const idx = row ? order.indexOf(row.id) : -1;
  const prev = idx > 0 ? order[idx - 1] : null;
  const next = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null;

  /** What goes to the server: every column of a new row, only the changed ones of an existing row. The form may have
   *  been open for a while, and a column nobody touched here must not put back an older value. */
  const changes = (): Row => Object.fromEntries((isNew ? fields : fields.filter((f) => dirty.includes(f))).map((f) => [f.name, coerce(f, values[f.name])]));

  const save = async (another = false, close = false): Promise<boolean> => {
    if (!isNew && !dirty.length) return true;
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
      return false;
    }
    const out: Row = { ...(row ? { id: row.id } : {}), ...changes() };
    if (isChild) {
      // A new child row names its parent; an existing one sends it only when changed (moving a row to another
      // parent is allowed).
      const parentId = coerce(parentField!, values.parent) as string | null;
      if (!row || dirty.some((f) => f.name === "parent")) out.parent = parentId;
    }
    justSaved.current = true; // the row that comes back is the saved one: the form takes it as it is
    const ok = await onSave(out, { another, close });
    if (!ok) justSaved.current = false;
    return ok;
  };
  const discardEdits = () => {
    setValues(initial);
    setTried(false);
  };
  /** Do something that leaves this row (another row, a linked one, its schema). Unsaved edits are asked about first;
   *  `go` is given the values that were saved on the way, if any. */
  const leaving = (go: (saved: Row) => void) => {
    if (dirty.length) setLeave({ count: dirty.length, go });
    else go({});
  };
  const navigate = (id: string) => leaving(() => onNavigate(id));
  const openRef = (t: string, value: string, field?: string) => leaving(() => onOpenRef(t, value, field));
  const openFiltered = (t: string, field: string, id: string) => leaving(() => onOpenFiltered(t, field, id));
  const openSchema = () => leaving(() => onEditSchema());
  const discardAndLeave = () => {
    const go = leave?.go;
    setLeave(null);
    discardEdits();
    onDirty(0);
    go?.({});
  };
  const saveAndLeave = async () => {
    const go = leave?.go;
    const saved = changes();
    setLeaveSaving(true);
    const ok = await save();
    setLeaveSaving(false);
    setLeave(null);
    if (ok) { onDirty(0); go?.(saved); }
  };
  useEffect(() => {
    onDirty(editing ? dirty.length : 0);
  });
  useEffect(() => () => onDirty(0), [onDirty]);
  // Fresh on every render, so it saves what the form holds right now.
  useEffect(() => {
    saveRef.current = () => save(false, true);
    return () => { saveRef.current = null; };
  });

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (modalAbove(root.current)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (editing) save();
        return;
      }
      const step = stepOf(e);
      if (!step || isEditableTarget(e.target)) return; // in a field the same keys select text
      e.preventDefault();
      const to = step > 0 ? next : prev;
      if (to) navigate(to);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });

  const tf = titleField(table);
  const title = isNew ? `New ${table.stem}` : String((tf && plainValue(tf, row?.[tf.name])) || shortId(row?.id));
  const byName = useMemo(() => new Map(placed.map((f) => [f.name, f])), [placed]);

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
  const countOf = (i: number) => inboundCounts[i]?.data?.total ?? 0;
  const capped = (i: number) => !!inboundCounts[i]?.data?.total_capped;
  const relatedCount = inboundCounts.reduce((s, q) => s + (q.data?.total ?? 0), 0);
  const auditQuery = useQuery({
    queryKey: ["row-audit", table.plugin, table.table, rowId],
    queryFn: () => audit.entries(table.plugin, table.table, rowId!),
    enabled: !!rowId && table.audit && tab === "history",
  });
  const trail = useMemo(() => (auditQuery.data?.rows ?? []).map(describeAudit), [auditQuery.data]);

  /** One field read-only; `flow` lets a long text take the whole row of a flowing grid. */
  const viewCell = (f: SchemaField, flow: boolean) => {
    if (!row) return null;
    const wide = f.type === "TEXT" || f.type === "JSON" || f.type === "MULTIFILE";
    const stored = row[f.name];
    const empty = f.type !== "BOOLEAN" && (stored === null || stored === undefined || stored === "" || (f.type === "MULTIFILE" && Array.isArray(stored) && stored.length === 0));
    return (
      <div key={f.name} className={cn("flex min-w-0 flex-col gap-1", flow && wide && "@[500px]:col-span-2", flow && wide && maximized && "@[900px]:col-span-3")}>
        <dt className="flex items-center gap-1.5 text-[12px] text-text-faint">
          <TypeBadge type={f.type} />
          <span className="font-mono">{f.name}</span>
        </dt>
        <dd className={cn("min-w-0 text-left text-[13.5px]", wide ? "whitespace-pre-wrap break-words" : "truncate", empty && "text-text-faint")}>
          {empty ? "—" : f.type === "BOOLEAN" ? (row[f.name] ? "Yes" : "No") : f.type === "MULTIFILE" ? <MultiFileView value={stored} /> : wide ? plainValue(f, row[f.name]) : <CellView field={f} row={row} onOpenRef={openRef} />}
        </dd>
      </div>
    );
  };
  /** One field as a form control, with its error once the user has tried to save or touched it. */
  const editCell = (f: SchemaField, flow: boolean) => {
    const wide = f.type === "TEXT" || f.type === "JSON" || f.type === "MULTIFILE";
    return (
      <FormField
        key={f.name}
        id={`rp-${f.name}`}
        field={f}
        value={values[f.name]}
        error={tried || dirty.includes(f) ? errors[f.name] : undefined}
        changed={dirty.includes(f)}
        className={cn(flow && wide && "@[500px]:col-span-2", flow && wide && maximized && "@[900px]:col-span-3")}
        onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))}
        onOpenRef={openRef}
      />
    );
  };
  /** A Child table field: its rows in place, with Add / Edit / Delete (once this row is saved). */
  const childCell = (f: SchemaField) => (
    <div key={f.name} className="col-span-full min-w-0">
      <ChildRows field={f} parentTable={table.table} parentId={row?.id ?? null} canEdit={canEdit} editing={editing} overlayHost={overlayHost} tables={tables} onOpenRef={openRef} onOpenFiltered={openFiltered} onEditSchema={openSchema} onOpenAll={(t, id) => openFiltered(t, "parent", id)} />
    </div>
  );
  /** A child table's parent row and position: first on the first tab. */
  const parentCard = () => {
    const none = parentTables.length === 0;
    return (
      <section className="rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
        <h3 className="px-4 pt-3 text-[13px] font-semibold text-text">Parent row</h3>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 p-4 pt-3 @[500px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          {none && (
            <p className="rounded-lg bg-warning-bg px-3 py-2 text-[13px] text-text @[500px]:col-span-2">
              No table has a Child table field for <span className="font-mono">{table.stem}</span> yet, so it cannot hold rows. In the table that should own them, add a Child table field that points here.
              <Button size="xs" className="ml-2 align-middle" onClick={openSchema}>Open schema</Button>
            </p>
          )}
          {!none && editing && !lockedParent && parentField && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="rp-parent" className="flex items-center gap-1.5 text-[12.5px] font-medium text-text-muted">
                <TypeBadge type="REFERENCE" />
                <span className="font-mono text-text">parent</span>
                <span className="text-danger" aria-label="required">*</span>
                {dirty.some((f) => f.name === "parent") && <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Edited" />}
                {parentOwner(values.parent) ? <OpenLink table={parentOwner(values.parent)!} onOpen={() => openRef(parentOwner(values.parent)!, String(values.parent))} /> : <span className="ml-auto truncate text-[12px] font-normal text-text-faint">{parentTables.length > 1 ? `one of ${parentTables.length} tables` : `→ ${parentTables[0]}`}</span>}
              </label>
              <ParentControl id="rp-parent" parents={parentTables} value={(values.parent as string | null) ?? null} invalid={!!(tried && errors.parent)} onChange={(v) => setValues((cur) => ({ ...cur, parent: v }))} />
              {tried && errors.parent && <p className="text-[12px] text-danger">{errors.parent}</p>}
            </div>
          )}
          {!none && (!editing || lockedParent) && parentField && (
            <div className="flex min-w-0 flex-col gap-1">
              <dt className="flex items-center gap-1.5 text-[12px] text-text-faint"><TypeBadge type="REFERENCE" /><span className="font-mono">parent</span></dt>
              <dd className="min-w-0 truncate text-[13.5px]">{row || (lockedParent && values.parent) ? <CellView field={parentField} row={(row ?? { id: "", parent: values.parent }) as DataRow} onOpenRef={openRef} /> : "—"}</dd>
            </div>
          )}
        </div>
      </section>
    );
  };

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col bg-surface">
      <header className="shrink-0 border-b border-border px-4 pt-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex min-w-0 items-center gap-1.5 text-[12px] text-text-faint">
              <span className="min-w-0 truncate font-mono" title={table.table}>{table.table}</span>
              {!isNew && row && (
                <>
                  <span className="shrink-0">·</span>
                  <button type="button" onClick={() => copyText(row.id).then((ok) => ok && toast.info("Row id copied", row.id))} className="inline-flex shrink-0 items-center gap-1 font-mono hover:text-text" title="Copy row id">
                    {shortId(row.id)} <Copy size={11} />
                  </button>
                </>
              )}
            </p>
            <h2 className="mt-0.5 truncate text-[17px] font-semibold leading-snug text-text">{title}</h2>
          </div>
          <div className="-mr-1.5 flex shrink-0 items-center">
            {!isNew && (
              <>
                <IconButton label="Previous row (⇧↑)" icon={<ChevronUp size={16} />} disabled={!prev} onClick={() => prev && navigate(prev)} />
                <IconButton label="Next row (⇧↓)" icon={<ChevronDown size={16} />} disabled={!next} onClick={() => next && navigate(next)} />
                <IconButton ref={moreBtn} label="Row actions" icon={<MoreVertical size={16} />} onClick={() => setMenu((v) => !v)} />
              </>
            )}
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
          {!isNew && (
            <div role="tablist" aria-label="Related rows and history" className="flex shrink-0 items-center gap-0.5 pb-px">
              <ExtraTab icon={<Link2 size={15} />} label="Related" count={relatedCount} active={tab === "related"} onClick={() => setTab(tab === "related" ? "l0" : "related")} />
              <ExtraTab icon={<History size={15} />} label="History" count={table.audit ? trail.length : undefined} active={tab === "history"} onClick={() => setTab(tab === "history" ? "l0" : "history")} />
            </div>
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="scrollbar-thin @container min-h-0 flex-1 overflow-y-auto">
        {tab.startsWith("l") && (
          <div className="flex flex-col gap-3 bg-canvas p-3 @[500px]:p-4">
            {isChild && tab === "l0" && (editing || row) && parentCard()}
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
              const cell = (f: SchemaField) => (f.type === "TABLE" ? childCell(f) : editing ? editCell(f, !explicit) : row ? viewCell(f, !explicit) : null);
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
            <section>
              <h3 className="mb-2 text-[13px] font-semibold">Rows that point here</h3>
              {inbound.length === 0 ? (
                <p className="text-[13px] text-text-faint">No other table references {table.stem}.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {inbound.map((x, i) => (
                    <li key={`${x.table.table}.${x.field}`}>
                      <button type="button" disabled={!countOf(i)} onClick={() => openFiltered(x.table.table, x.field, row.id)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent">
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
                <Button size="xs" onClick={openSchema}>Open schema</Button>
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
                        <div className="mt-2 flex flex-col gap-2">
                          {e.changes.map((c) => (
                            <FieldDiff key={c.field} field={table.fields.find((x) => x.name === c.field) ?? ({ name: c.field, type: "STRING" } as SchemaField)} before={c.before} after={c.after} />
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

      </div>
      {/* Where a Child table draws its "delete these rows?" bar: the bottom of this pop-up, above its footer. */}
      <div ref={setOverlayHost} className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3" />
      </div>

      {editing && (
        <footer key={shake} className={cn("flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-sunken px-4 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))]", shake > 0 && "animate-shake")}>
          <span className="mr-auto flex items-center gap-2 text-[12.5px] text-text-muted">
            {tried && errorCount > 0 ? (
              <span className="text-danger">{errorCount} field{errorCount === 1 ? " needs" : "s need"} attention</span>
            ) : isNew ? (
              "Not saved yet"
            ) : !dirty.length ? (
              idx >= 0 ? <span className="tnum" title="Next or previous row: ⇧↓, ⇧↑">{idx + 1} of {order.length}</span> : "No changes"
            ) : (
              <>
                <span className="h-2 w-2 rounded-full bg-warning" />
                {dirty.length} unsaved change{dirty.length === 1 ? "" : "s"}
              </>
            )}
          </span>
          {isNew ? (
            <>
              <Button variant="ghost" onClick={onDiscard}>{dirty.length ? "Discard" : "Cancel"}</Button>
              <Button onClick={() => save(true)} className="max-sm:hidden">Create and add another</Button>
              <Button variant="primary" onClick={() => save()} kbd="⌘S">Create</Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={dirty.length ? discardEdits : onClose}>{dirty.length ? "Discard" : "Close"}</Button>
              <Button variant="primary" disabled={!dirty.length} onClick={() => save()} kbd="⌘S">Save</Button>
            </>
          )}
        </footer>
      )}
      {!isNew && !editing && (
        <footer className="flex shrink-0 items-center gap-3 border-t border-border px-4 py-2 text-[12px] text-text-faint max-sm:hidden">
          <span className="flex items-center gap-1"><Kbd>⇧↓</Kbd><Kbd>⇧↑</Kbd> next / previous</span>
          <span className="flex items-center gap-1"><Kbd>M</Kbd> maximize</span>
          <span className="flex items-center gap-1"><Kbd>Esc</Kbd> close</span>
          {row && idx >= 0 && <span className="ml-auto tnum">{idx + 1} of {order.length}</span>}
        </footer>
      )}

      {row && (
        <Popover anchor={moreBtn.current} open={menu} onClose={() => setMenu(false)} placement="bottom-end" width={230} title="Row actions" className="p-1">
          <MenuItem icon={<CopyPlus size={14} />} onSelect={() => { setMenu(false); leaving((saved) => onDuplicate({ ...cleanRow(row), ...saved })); }}>Duplicate row</MenuItem>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(JSON.stringify(cleanRow(row), null, 2)).then((ok) => ok && toast.info("Row copied as JSON")); }}>Copy as JSON</MenuItem>
          <MenuItem icon={<Copy size={14} />} onSelect={() => { setMenu(false); copyText(row.id).then((ok) => ok && toast.info("Row id copied", row.id)); }}>Copy row id</MenuItem>
          <MenuSep />
          <MenuItem icon={<Trash2 size={14} />} danger onSelect={() => { setMenu(false); onDelete(row.id); }}>Delete row</MenuItem>
        </Popover>
      )}
      {leave && <UnsavedDialog isNew={false} stem={table.stem} count={leave.count} saving={leaveSaving} onKeep={() => setLeave(null)} onDiscard={discardAndLeave} onSave={() => void saveAndLeave()} />}
    </div>
  );
}

