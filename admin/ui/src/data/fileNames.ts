import { rows as rowsApi } from "@/api/endpoints";
import type { Row, SchemaField } from "@/api/types";
import { knownLabel, rememberNames } from "./refs";

/* A FILE column holds a filer file id; people want the file's name. Names are kept in the same cache the
   reference labels use (under the table "filerfile", keyed by file id), so a cell re-reads them the same way. */

export const FILES_TABLE = "filerfile";

/** The name of a file, or null while it is not known. */
export const fileName = (fileId: unknown): string | null => (fileId ? knownLabel(FILES_TABLE, String(fileId)) : null);

const pending = new Set<string>();

/** Fetches the names of the files the given rows hold in their FILE columns, for the ones not known yet. */
export async function loadFileNames(fields: SchemaField[], rows: Row[]): Promise<void> {
  const cols = fields.filter((f) => f.type === "FILE").map((f) => f.name);
  if (!cols.length) return;
  const wanted = new Set<string>();
  for (const r of rows)
    for (const c of cols) {
      const v = r[c];
      if (typeof v === "string" && v && !fileName(v) && !pending.has(v)) wanted.add(v);
    }
  if (!wanted.size) return;
  const ids = [...wanted];
  for (const id of ids) pending.add(id);
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const page = await rowsApi.list({ table: FILES_TABLE, filters: { file_id: { in: chunk } }, limit: chunk.length, with_total: false });
      rememberNames(FILES_TABLE, page.rows.map((r) => [String(r.file_id), String(r.original_filename ?? r.file_id)] as [string, string]));
    }
  } catch {
    // A name that cannot be fetched stays the file id; the page itself still works.
  } finally {
    for (const id of ids) pending.delete(id);
  }
}
