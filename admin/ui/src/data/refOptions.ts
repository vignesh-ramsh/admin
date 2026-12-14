import { useMemo } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { rows as rowsApi } from "@/api/endpoints";
import type { SchemaField } from "@/api/types";
import { useDebounced } from "../lib/hooks";
import { fieldsOf, labelOfRow, rememberLabels, tableOfStem } from "./refs";

export interface RefOption {
  /** What a REFERENCE field stores: the row's id, or its `target_field` value. */
  value: string;
  label: string;
  /** The row's id, always (for the short id shown beside a name). */
  id: string;
}

const PAGE = 30;

interface OptionPage {
  options: RefOption[];
  next: string | null;
}

/** Rows of `table` that match `term`, 30 at a time: `loadMore` asks for the next 30 (the server pages by cursor),
 *  for the pickers. `key` is the column to hand back as the value instead of the row's id (a unique field). */
export function useRowOptions({ table, key, term, enabled = true }: { table: string | undefined; key?: string | null; term: string; enabled?: boolean }) {
  const q = useDebounced(term.trim(), 200);
  const query = useInfiniteQuery({
    queryKey: ["ref-options", table, key ?? null, q],
    enabled: enabled && !!table,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last: OptionPage) => last.next,
    queryFn: async ({ pageParam }): Promise<OptionPage> => {
      const fields = await fieldsOf(table!);
      const page = await rowsApi.list({ table: table!, search: q ? [q] : [], after: pageParam, limit: PAGE, with_total: false });
      rememberLabels(table!, fields, page.rows);
      const options: RefOption[] = page.rows.map((r) => ({ id: String(r.id), value: key ? String(r[key] ?? r.id) : String(r.id), label: labelOfRow(fields, r) }));
      return { options, next: page.next_cursor };
    },
  });
  const options = useMemo(() => query.data?.pages.flatMap((p) => p.options) ?? [], [query.data]);
  return {
    options,
    /** Fetching anything: the first page, a new search or the next page. */
    loading: query.isFetching,
    loadingMore: query.isFetchingNextPage,
    hasMore: !!query.hasNextPage,
    loadMore: () => {
      if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
    },
  };
}

/** The same for a REFERENCE field: rows of its target table. */
export function useRefOptions(f: SchemaField, term: string, enabled = true) {
  return useRowOptions({ table: tableOfStem(f.target), key: f.target_field && f.target_field !== "id" ? f.target_field : null, term, enabled });
}
