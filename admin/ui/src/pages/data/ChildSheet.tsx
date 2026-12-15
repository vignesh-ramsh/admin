import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { rows as rowsApi, trash as trashApi } from "@/api/endpoints";
import { actionError } from "@/api/errors";
import { keys } from "@/api/query";
import type { Row, TableMeta } from "@/api/types";
import { plural } from "../../lib/format";
import type { DataRow } from "../../data/rows";
import type { TableInfo } from "../../data/tables";
import { Sheet } from "../../ui/Dialog";
import { useToast } from "../../ui/Toast";
import { DeleteDialog, UnsavedDialog } from "./DataDialogs";
import { RowPanel } from "./RowPanel";

/** One child row, opened from its parent's Row Details: the same panel the Data Browser opens for any row (every
 *  field as its own control, reference links, the Edit History tab), with the parent fixed to the row it was opened
 *  from. It keeps its own unsaved-changes prompt and saves straight to the server. */
export function ChildSheet({
  child, tables, parentId, id, seed, order, rows, onOpen, onClose, onChanged, onOpenRef, onOpenFiltered, onEditSchema,
}: {
  child: TableInfo;
  tables: TableMeta[];
  parentId: string;
  /** The row's id, or "new". */
  id: string;
  seed: Row | null;
  /** The parent's child rows in list order, for next / previous. */
  order: string[];
  rows: DataRow[];
  onOpen: (id: string, seed?: Row | null) => void;
  onClose: () => void;
  /** After any change: reload the parent's table of rows. */
  onChanged: () => Promise<void>;
  onOpenRef: (table: string, value: string, field?: string) => void;
  onOpenFiltered: (table: string, field: string, id: string) => void;
  onEditSchema: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const isNew = id === "new";
  const listed = isNew ? undefined : rows.find((r) => r.id === id);
  const rowQuery = useQuery({ queryKey: keys.row(child.table, id), queryFn: () => rowsApi.get(child.table, id), enabled: !isNew, placeholderData: listed, staleTime: 10_000 });
  const panelRow: DataRow | null = rowQuery.data ? { ...rowQuery.data, id: String(rowQuery.data.id) } : null;
  const dirty = useRef(0);
  const saveRef = useRef<(() => Promise<boolean>) | null>(null);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const closeNow = () => {
    dirty.current = 0;
    setLeaving(null);
    onClose();
  };
  /** Dismissed (outside click, Esc, the X): with unsaved edits, ask what to do with them first. */
  const close = () => {
    if (dirty.current > 0) setLeaving(dirty.current);
    else closeNow();
  };
  const saveAndLeave = async () => {
    setLeaveSaving(true);
    try {
      await saveRef.current?.();
    } finally {
      setLeaveSaving(false);
      setLeaving(null);
    }
  };

  const save = async (values: Row, opts: { another?: boolean; close?: boolean }): Promise<boolean> => {
    const creating = !values.id;
    try {
      const saved = await rowsApi.save(child.table, values);
      await Promise.all([onChanged(), qc.invalidateQueries({ queryKey: keys.row(child.table, String(saved.id ?? values.id)) })]);
      toast.success(creating ? `${child.stem} created` : "Changes saved");
      if (opts.close) closeNow();
      else if (creating) {
        if (opts.another) onOpen("new", { parent: parentId });
        else onOpen(String(saved.id));
      }
      return true;
    } catch (e) {
      toast.error("Could not save", actionError(e));
      return false;
    }
  };

  const remove = async () => {
    if (!deleteId) return;
    setDeleting(true);
    try {
      const done = await rowsApi.remove(child.table, deleteId);
      await onChanged();
      const undo = Object.values(done.trash_ids);
      toast.success(`${plural(1, "row")} moved to Trash`, "Restore it from Trash.", undo.length ? { label: "Undo", run: () => void Promise.all(undo.map((t) => trashApi.restore(t))).then(onChanged).catch((e) => toast.error("Could not restore", actionError(e))) } : undefined);
      setDeleteId(null);
      closeNow();
    } catch (e) {
      toast.error("Could not delete", actionError(e));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Sheet label={isNew ? `New ${child.stem}` : `${child.stem} row`} onClose={close} width={620}>
        {isNew || panelRow ? (
          <RowPanel
            key={isNew ? `new-${seed ? "s" : "b"}` : panelRow!.id}
            table={child}
            tables={tables}
            row={isNew ? null : panelRow}
            isNew={isNew}
            seed={isNew ? { parent: parentId, ...(seed ?? {}) } : null}
            order={order}
            lockedParent
            onClose={close}
            onDiscard={closeNow}
            onDirty={(n) => { dirty.current = n; }}
            saveRef={saveRef}
            onNavigate={(next) => onOpen(next)}
            onSave={save}
            onDuplicate={(values) => {
              // A copy starts without the row's identity and without values that must stay unique.
              const uniques = new Set(child.fields.filter((f) => f.unique).map((f) => f.name));
              const copy = Object.fromEntries(Object.entries(values).filter(([k]) => !["id", "created_at", "created_by", "updated_at", "updated_by", "idx"].includes(k) && !uniques.has(k)));
              onOpen("new", { parent: parentId, ...copy });
            }}
            onDelete={(rowId) => setDeleteId(rowId)}
            onOpenFiltered={onOpenFiltered}
            onOpenRef={onOpenRef}
            onEditSchema={onEditSchema}
          />
        ) : rowQuery.isError ? (
          <div className="p-6 text-[13px] text-danger">Could not open this row. {actionError(rowQuery.error)}</div>
        ) : (
          <div className="p-6 text-[13px] text-text-faint">Loading…</div>
        )}
      </Sheet>
      {leaving !== null && <UnsavedDialog isNew={isNew} stem={child.stem} count={leaving} saving={leaveSaving} onKeep={() => setLeaving(null)} onDiscard={closeNow} onSave={() => void saveAndLeave()} />}
      {deleteId && <DeleteDialog count={1} table={child.stem} onClose={() => (deleting ? undefined : setDeleteId(null))} onConfirm={() => void remove()} />}
    </>
  );
}
