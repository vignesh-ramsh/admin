import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { rows as rowsApi } from "@/api/endpoints";
import type { SchemaField } from "@/api/types";
import { fieldsOf, labelOfRow, rememberLabels, tableOfStem } from "./refs";

export interface RefOption {
  /** What a REFERENCE field stores: the row's id, or its `target_field` value. */
  value: string;
  label: string;
  /** The row's id, always (for the short id shown beside a name). */
  id: string;
}

/** Rows of a REFERENCE field's target table that match `term`, for the pickers (30 at most). */
export function useRefOptions(f: SchemaField, term: string, enabled = true) {
  const table = tableOfStem(f.target);
  const key = f.target_field && f.target_field !== "id" ? f.target_field : null;
  const q = term.trim();
  const query = useQuery({
    queryKey: ["ref-options", table, key, q],
    enabled: enabled && !!table,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<RefOption[]> => {
      const fields = await fieldsOf(table!);
      const page = await rowsApi.list({ table: table!, search: q ? [q] : [], limit: 30, with_total: false });
      rememberLabels(table!, fields, page.rows);
      return page.rows.map((r) => ({ id: String(r.id), value: key ? String(r[key] ?? r.id) : String(r.id), label: labelOfRow(fields, r) }));
    },
  });
  return { options: query.data ?? [], loading: query.isFetching };
}
