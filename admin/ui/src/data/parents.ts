import { rows as rowsApi } from "@/api/endpoints";
import type { Row } from "@/api/types";
import { fetchRowsById, knownLabel, notifyRefLabels, shortId } from "./refs";

/* A child table's rows point at their parent row by its id. A child table can have several parent tables, and
   with more than one the id alone does not say which table it is in, so this finds out (by asking each parent
   table in turn for the ids still unplaced) and remembers: the Data Browser shows "Order · SO-0012" instead of a
   UUID, and the form knows which table to offer when a row is opened. */

const owners = new Map<string, string>(); // parent id -> the parent table it was found in
const pending = new Set<string>();

/** The table `id` was found in, or undefined while unknown (or when it is in none of them). */
export function parentOwner(id: unknown): string | undefined {
  return typeof id === "string" ? owners.get(id) : undefined;
}

/** What to call a parent row, once known; null until then. */
export function parentRef(id: unknown): { table: string; label: string } | null {
  const table = parentOwner(id);
  if (!table) return null;
  return { table, label: knownLabel(table, String(id)) ?? shortId(id) };
}

/** Finds the parent table of every distinct `parent` id in `rows` that is not placed yet. */
export async function loadParents(parentTables: string[], rows: Row[]): Promise<void> {
  let todo = [...new Set(rows.map((r) => r.parent).filter((v): v is string => typeof v === "string" && !!v && !owners.has(v) && !pending.has(v)))];
  if (!todo.length || !parentTables.length) return;
  for (const id of todo) pending.add(id);
  const asked = todo;
  try {
    for (const table of parentTables) {
      if (!todo.length) break;
      try {
        const found = await fetchRowsById(table, todo);
        for (const r of found) owners.set(String(r.id), table);
        // fetchRowsById told the page about the names before the owners above were stored: tell it again.
        if (found.length) notifyRefLabels();
        const got = new Set(found.map((r) => String(r.id)));
        todo = todo.filter((id) => !got.has(id));
      } catch {
        // A parent table that cannot be read leaves its rows as an id; the page itself still works.
      }
    }
  } finally {
    for (const id of asked) pending.delete(id);
  }
}

/** The number to give a new row of a child table so it comes last among its parent's rows. */
export async function nextIdx(childTable: string, parentId: string): Promise<number> {
  const page = await rowsApi.list({ table: childTable, filters: { parent: { eq: parentId } }, limit: 1, with_total: true });
  return (page.total ?? 0) + 1;
}
