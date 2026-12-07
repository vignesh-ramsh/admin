import type { Row } from "@/api/types";

/** A row as the Data Browser handles it: the server's columns, with the id known to be there. */
export type DataRow = Row & { id: string };

export function asDataRows(rows: Row[]): DataRow[] {
  return rows.map((r) => ({ ...r, id: String(r.id) }));
}
