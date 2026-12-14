import { useSyncExternalStore } from "react";
import { queryClient, keys } from "@/api/query";
import { rows as rowsApi, tables } from "@/api/endpoints";
import type { Row, SchemaField, TableMeta } from "@/api/types";
import { titleField } from "../pages/data/model";
import { fieldOf } from "./tables";

/* What a REFERENCE value is called. A row holds the id of the row it points at;
   people want its name. Names are fetched in batches, one request per target
   table for a whole page of rows, and kept in a small cache that components
   read synchronously (refLabel) and re-read when it grows (useRefLabelVersion). */

const labels = new Map<string, string>();
const pending = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};

const CHUNK = 100;
const keyOf = (table: string, id: string) => `${table}|${id}`;
const short = (id: unknown) => `${String(id).slice(0, 8)}…`;

/** True for a reference to the target's `id`; false when it holds a natural key (`target_field`). */
const byId = (f: SchemaField) => !f.target_field || f.target_field === "id";

function metas(): TableMeta[] {
  return queryClient.getQueryData<TableMeta[]>(keys.tableMeta) ?? [];
}

/** Physical table of a schema file stem, or undefined while the table list has not loaded. */
export function tableOfStem(stem: string | undefined): string | undefined {
  return stem ? metas().find((m) => m.name === stem)?.table : undefined;
}

/** The text to show for a REFERENCE value; its id's start until the real one arrives. */
export function refLabel(f: SchemaField, v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (!byId(f)) return String(v);
  const table = tableOfStem(f.target);
  if (!table) return short(v);
  return labels.get(keyOf(table, String(v))) ?? short(v);
}

/** The cached name of one row of `table`, or null while it is not known. */
export function knownLabel(table: string, id: string): string | null {
  return labels.get(keyOf(table, id)) ?? null;
}

/** The start of an id, for a row whose name is not known yet. */
export const shortId = short;
/** Tells every page showing names that the cache gained something (for caches that live beside this one). */
export const notifyRefLabels = (): void => bump();

export function useRefLabelVersion(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    () => version,
  );
}

export function labelOfRow(fields: SchemaField[], row: Row): string {
  const f = titleField({ fields });
  const v = f ? row[f.name] : null;
  return v === null || v === undefined || v === "" ? short(row.id) : String(v);
}

export async function fieldsOf(table: string): Promise<SchemaField[]> {
  const schema = await queryClient.fetchQuery({ queryKey: keys.tableSchema(table), queryFn: () => tables.schema(table), staleTime: 60_000 });
  return schema.fields.map(fieldOf);
}

/** Fetches the rows of `table` with these ids (in chunks) and remembers their names; resolves to the rows found. */
export async function fetchRowsById(table: string, ids: string[]): Promise<Row[]> {
  const found: Row[] = [];
  const targetFields = await fieldsOf(table);
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const page = await rowsApi.list({ table, filters: { id: { in: chunk } }, limit: chunk.length, with_total: false });
    for (const r of page.rows) labels.set(keyOf(table, String(r.id)), labelOfRow(targetFields, r));
    found.push(...page.rows);
  }
  bump();
  return found;
}

/** Fetches the names of every row the given rows point at that is not known yet. */
export async function loadRefLabels(fields: SchemaField[], rows: Row[]): Promise<void> {
  const wanted = new Map<string, Set<string>>();
  for (const f of fields) {
    if (f.type !== "REFERENCE" || !byId(f)) continue;
    const table = tableOfStem(f.target);
    if (!table) continue;
    for (const r of rows) {
      const v = r[f.name];
      if (typeof v !== "string" || !v) continue;
      const k = keyOf(table, v);
      if (labels.has(k) || pending.has(k)) continue;
      pending.add(k);
      if (!wanted.has(table)) wanted.set(table, new Set());
      wanted.get(table)!.add(v);
    }
  }
  await Promise.all(
    [...wanted].map(async ([table, ids]) => {
      const list = [...ids];
      try {
        await fetchRowsById(table, list);
      } catch {
        // A name that cannot be fetched stays the start of its id; the page itself still works.
      } finally {
        for (const id of list) pending.delete(keyOf(table, id));
        bump();
      }
    }),
  );
}

/** Remember names that are not row titles (a file's name, by its file id), under any table key. */
export function rememberNames(table: string, names: [string, string][]): void {
  for (const [id, name] of names) labels.set(keyOf(table, id), name);
  bump();
}

/** Remember names learned elsewhere (a picker's results, a row just opened). */
export function rememberLabels(table: string, fields: SchemaField[], rows: Row[]): void {
  for (const r of rows) labels.set(keyOf(table, String(r.id)), labelOfRow(fields, r));
  bump();
}

export function forgetRefLabels(): void {
  labels.clear();
  bump();
}
