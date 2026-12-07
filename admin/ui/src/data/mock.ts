import { useMemo, useSyncExternalStore } from "react";
import type { SchemaField } from "@/api/types";
import { fieldsFor, rowCount, rowsOf, schemaByStem, tableOf, type Row } from "./db";
import type { SchemaFile } from "./schemas";
import { useWorkspace } from "./workspace";

/* The in-memory sample tables and rows. Only the pages that have not moved to
   the API (Trash, Import/Export, the Schema Builder, ...) still read them; the
   Data Browser does not. Delete this file with the last of them. */

/* ---------- tables ---------- */

export interface MockTableInfo {
  table: string;
  stem: string;
  plugin: string;
  system: boolean;
  child: boolean;
  audit: boolean;
  readOnly: boolean;
  applied: boolean;
  fields: SchemaField[];
  count: number;
  file: SchemaFile;
}

export const SYSTEM_COLUMNS: SchemaField[] = [
  { id: "sys:created_at", name: "created_at", type: "DATETIME", list: false },
  { id: "sys:updated_at", name: "updated_at", type: "DATETIME", list: false },
  { id: "sys:created_by", name: "created_by", type: "STRING", list: false },
  { id: "sys:updated_by", name: "updated_by", type: "STRING", list: false },
];

export function useMockTables(): MockTableInfo[] {
  const { files } = useWorkspace();
  return useMemo(
    () =>
      files
        .filter((f) => f.kind === "schemas")
        .map((f) => ({
          table: tableOf(f),
          stem: f.name,
          plugin: f.plugin,
          system: !!f.content.system,
          child: !!f.content.child,
          audit: !!f.content.audit,
          readOnly: !!f.readOnly,
          applied: f.applied,
          fields: fieldsFor(f, files),
          count: f.applied ? rowCount(tableOf(f)) : 0,
          file: f,
        })),
    [files],
  );
}


/* ---------- rows store (edits live across page switches) ---------- */

const overrides = new Map<string, Row[]>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => {
  version++;
  listeners.forEach((l) => l());
};

export function getRows(table: string): Row[] {
  return overrides.get(table) ?? rowsOf(table);
}
export function setRows(table: string, rows: Row[]) {
  overrides.set(table, rows);
  emit();
}
export function useRows(table: string | null): Row[] {
  const v = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (table ? getRows(table) : []), [table, v]);
}

export function newRowId(): string {
  const h = () => Math.floor(Math.random() * 16).toString(16);
  const s = (n: number) => Array.from({ length: n }, h).join("");
  return `${s(8)}-${s(4)}-4${s(3)}-a${s(3)}-${s(12)}`;
}


export { schemaByStem };
