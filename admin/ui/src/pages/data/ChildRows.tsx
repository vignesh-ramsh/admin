import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Pencil, Plus, Rows3, Trash2 } from "lucide-react";
import { rows as rowsApi, trash as trashApi } from "@/api/endpoints";
import { actionError } from "@/api/errors";
import { keys } from "@/api/query";
import type { Row, SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { plural } from "../../lib/format";
import { asDataRows, type DataRow } from "../../data/rows";
import { loadFileNames } from "../../data/fileNames";
import { nextIdx } from "../../data/parents";
import { loadRefLabels, tableOfStem, useRefLabelVersion } from "../../data/refs";
import { useTable, type TableInfo } from "../../data/tables";
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Input } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { CellView, coerce, FormField, validateValue } from "./cells";
import { isKeyColumn } from "./model";

/* The rows of a Child table field, inside the parent row they belong to: a small table with Add, Edit and Delete.
   Each change is saved on its own, at once, the way the rest of the Data Browser saves a row; it does not wait for
   the parent's own Save. A child row is `parent = <this row's id>`, listed by its `idx`. */

/** The most rows listed; a table with more is opened whole (filtered to this parent) from the header. */
const LIMIT = 200;

const columnsOf = (child: TableInfo): SchemaField[] => {
  const own = child.fields.filter((f) => f.type !== "TABLE" && !isKeyColumn(f));
  const listed = own.filter((f) => f.list !== false);
  return (listed.length ? listed : own).slice(0, 6);
};

/** How many of the child table's own columns a narrow panel (a phone) shows; a wider one shows them all. */
const NARROW_COLS = 2;

export function ChildRows({ field, parentTable, parentId, canEdit, editing, onOpenAll }: { field: SchemaField; parentTable: string; parentId: string | null; canEdit: boolean; editing: boolean; onOpenAll: (childTable: string, parentId: string) => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  useRefLabelVersion();
  const childName = tableOfStem(field.target);
  const { table: child, loading: childLoading, error: childError } = useTable(childName ?? null);
  const [dialog, setDialog] = useState<null | { row: DataRow | null }>(null);
  const rowsKey = ["row-children", parentTable, field.name, parentId] as const;
  const list = useQuery({
    queryKey: rowsKey,
    enabled: !!parentId && !!childName && !!child,
    staleTime: 15_000,
    queryFn: () => rowsApi.list({ table: childName!, filters: { parent: { eq: parentId } }, order_by: ["idx"], limit: LIMIT, with_total: true }),
  });
  const rows = useMemo(() => asDataRows(list.data?.rows ?? []), [list.data]);
  const cols = useMemo(() => (child ? columnsOf(child) : []), [child]);
  useEffect(() => {
    if (child && rows.length) {
      void loadRefLabels(child.fields, rows);
      void loadFileNames(child.fields, rows);
    }
  }, [child, rows]);

  const refresh = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: rowsKey }), childName ? qc.invalidateQueries({ queryKey: keys.rows(childName) }) : undefined]);
  };
  const total = list.data?.total ?? rows.length;
  const writable = canEdit && !!child && !child.readOnly && !!parentId;

  const remove = async (row: DataRow) => {
    if (!childName) return;
    try {
      const done = await rowsApi.remove(childName, row.id);
      await refresh();
      const undo = Object.values(done.trash_ids);
      toast.success("Row moved to Trash", "Restore it from Trash.", undo.length ? { label: "Undo", run: () => void Promise.all(undo.map((t) => trashApi.restore(t))).then(refresh).catch((e) => toast.error("Could not restore", actionError(e))) } : undefined);
    } catch (e) {
      toast.error("Could not delete", actionError(e));
    }
  };

  const heading = (
    <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <Rows3 size={14} className="text-text-faint" />
      <h3 className="text-[13px] font-semibold"><span className="font-mono">{field.name}</span></h3>
      <span className="text-[12.5px] text-text-faint">
        {field.target}
        {parentId && child ? ` · ${list.isPending ? "loading" : plural(total, "row")}` : ""}
      </span>
      <span className="ml-auto flex items-center gap-1.5">
        {parentId && childName && total > 0 && (
          <Button size="xs" variant="ghost" icon={<ArrowUpRight size={12} />} onClick={() => onOpenAll(childName, parentId)} title={`Open ${field.target} with this row's rows only`}>
            Open as list
          </Button>
        )}
        {writable && (
          <Button size="xs" icon={<Plus size={12} />} onClick={() => setDialog({ row: null })}>
            Add row
          </Button>
        )}
      </span>
    </div>
  );

  if (!parentId) {
    return (
      <div>
        {heading}
        <p className="rounded-lg border border-dashed border-border-strong px-3 py-3 text-[13px] text-text-muted">Save this row first, then add its {field.name} rows here.</p>
      </div>
    );
  }
  if (!childName || childError) {
    return (
      <div>
        {heading}
        <p className="rounded-lg border border-dashed border-border-strong px-3 py-3 text-[13px] text-text-muted">The child table {field.target} is not available, so its rows cannot be shown.</p>
      </div>
    );
  }

  return (
    <div>
      {heading}
      {editing && writable && <p className="mb-2 text-[12px] text-text-faint">Changes to these rows are saved as you make them, not with this row&apos;s Save.</p>}
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[12.5px]">
          <thead className="bg-sunken text-left text-text-muted">
            <tr>
              <th scope="col" className="w-10 border-b border-border px-2.5 py-1.5 text-right font-mono font-medium">#</th>
              {cols.map((f, i) => <th key={f.name} scope="col" className={cn("whitespace-nowrap border-b border-border px-2.5 py-1.5 font-mono font-medium", i >= NARROW_COLS && "hidden @[520px]:table-cell")}>{f.name}</th>)}
              {writable && <th scope="col" className="sticky right-0 w-px border-b border-border bg-sunken px-1.5 py-1.5"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {(childLoading || list.isPending) && <tr><td colSpan={cols.length + 2} className="px-2.5 py-3 text-text-faint">Loading…</td></tr>}
            {rows.map((r) => (
              <tr key={r.id} onClick={writable ? () => setDialog({ row: r }) : undefined} className={cn("group border-b border-border last:border-0", writable && "cursor-pointer hover:bg-hover")}>
                <td className="tnum px-2.5 py-1.5 text-right text-text-faint">{String(r.idx ?? "")}</td>
                {cols.map((f, i) => <td key={f.name} className={cn("max-w-[260px] whitespace-nowrap px-2.5 py-1.5 text-text-muted", i >= NARROW_COLS && "hidden @[520px]:table-cell")}><span className="block truncate"><CellView field={f} row={r} /></span></td>)}
                {writable && (
                  <td className="sticky right-0 whitespace-nowrap bg-surface px-1 py-0.5 text-right group-hover:bg-hover" onClick={(e) => e.stopPropagation()}>
                    <IconButton label={`Edit row ${r.idx ?? ""}`} icon={<Pencil size={13} />} onClick={() => setDialog({ row: r })} />
                    <IconButton label={`Delete row ${r.idx ?? ""}`} icon={<Trash2 size={13} />} onClick={() => void remove(r)} className="hover:text-danger" />
                  </td>
                )}
              </tr>
            ))}
            {!list.isPending && !childLoading && rows.length === 0 && (
              <tr>
                <td colSpan={cols.length + 2} className="px-2.5 py-3 text-text-faint">
                  No rows yet.{writable && <> <button type="button" onClick={() => setDialog({ row: null })} className="font-medium text-accent-700 hover:underline dark:text-accent-300">Add the first one</button>.</>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {total > rows.length && (
        <p className="mt-1.5 text-[12px] text-text-faint">
          Showing the first {rows.length} of {total}.{" "}
          <button type="button" onClick={() => onOpenAll(childName, parentId)} className="font-medium text-accent-700 hover:underline dark:text-accent-300">Open all as a list</button>
        </p>
      )}
      {dialog && child && (
        <ChildRowDialog
          child={child}
          parentId={parentId}
          row={dialog.row}
          onClose={() => setDialog(null)}
          onSaved={async (another) => {
            await refresh();
            if (!another) setDialog(null);
            else setDialog({ row: null });
          }}
        />
      )}
    </div>
  );
}

/** The form for one child row: its own columns, and its place in the list. Saved straight to the server. */
function ChildRowDialog({ child, parentId, row, onClose, onSaved }: { child: TableInfo; parentId: string; row: DataRow | null; onClose: () => void; onSaved: (another: boolean) => Promise<void> }) {
  const toast = useToast();
  const fields = useMemo(() => child.fields.filter((f) => f.type !== "TABLE" && !isKeyColumn(f)), [child.fields]);
  const isNew = !row;
  const [values, setValues] = useState<Record<string, unknown>>(() => (row ? { ...row } : Object.fromEntries(fields.map((f) => [f.name, f.default ?? (f.type === "BOOLEAN" ? false : null)]))));
  const [position, setPosition] = useState<string>(row?.idx != null ? String(row.idx) : "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = useMemo(() => {
    const out: Record<string, string> = {};
    for (const f of fields) {
      const e = validateValue(f, coerce(f, values[f.name]), isNew);
      if (e) out[f.name] = e;
    }
    return out;
  }, [fields, values, isNew]);
  const positionError = position.trim() !== "" && !/^\d+$/.test(position.trim()) ? "A whole number, 0 or more" : null;
  const invalid = Object.keys(errors).length + (positionError ? 1 : 0);

  const save = async (another: boolean) => {
    setTried(true);
    if (invalid) return;
    setBusy(true);
    try {
      const idx = position.trim() === "" ? (isNew ? await nextIdx(child.table, parentId) : row!.idx) : Number(position);
      const data: Row = { ...(isNew ? { parent: parentId } : { id: row!.id }), ...Object.fromEntries(fields.map((f) => [f.name, coerce(f, values[f.name])])), idx };
      await rowsApi.save(child.table, data);
      toast.success(isNew ? "Row added" : "Row saved");
      await onSaved(another && isNew);
    } catch (e) {
      toast.error("Could not save", actionError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={isNew ? `Add a ${child.stem} row` : `Edit ${child.stem} row`}
      icon={<Rows3 size={16} />}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          {isNew && <Button disabled={busy} onClick={() => void save(true)} className="max-sm:hidden">Save and add another</Button>}
          <Button variant="primary" disabled={busy} onClick={() => void save(false)} kbd="⌘S">{isNew ? "Add row" : "Save"}</Button>
        </>
      }
    >
      <form
        className="grid grid-cols-1 gap-x-5 gap-y-3.5 pt-1 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); void save(false); }}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(false); } }}
      >
        {fields.map((f) => (
          <FormField
            key={f.name}
            id={`cr-${f.name}`}
            field={f}
            value={values[f.name]}
            error={tried ? errors[f.name] : undefined}
            className={f.type === "TEXT" || f.type === "JSON" ? "sm:col-span-2" : undefined}
            onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))}
          />
        ))}
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="cr-idx" className="flex items-center gap-1.5 text-[12.5px] font-medium text-text-muted">
            <span className="font-mono text-text">idx</span>
            <span className="ml-auto text-[12px] font-normal text-text-faint">Position</span>
          </label>
          <Input id="cr-idx" value={position} inputMode="numeric" invalid={tried && !!positionError} placeholder={isNew ? "Last" : undefined} onChange={(e) => setPosition(e.target.value)} className="tnum" />
          {tried && positionError ? <p className="text-[12px] text-danger">{positionError}</p> : <p className="text-[12px] text-text-faint">Rows are listed by this number{isNew ? "; empty puts it last." : "."}</p>}
        </div>
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
