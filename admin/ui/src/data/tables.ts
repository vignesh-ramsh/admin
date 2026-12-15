import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { tables } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { FieldMeta, LayoutEntry, SchemaField, TableMeta, TableSchema } from "@/api/types";

/* Tables as the Data Browser sees them: the list from list_table_meta, and, for
   the one that is open, its fields from get_table_schema. */

export interface TableListItem {
  /** Physical table name, what every row endpoint takes. */
  table: string;
  /** Schema file stem; what a REFERENCE field's `target` is. */
  stem: string;
  plugin: string;
  system: boolean;
  child: boolean;
  audit: boolean;
  /** Rows cannot be written through the generic Data Browser. */
  readOnly: boolean;
  /** False while the schema file exists only on disk. */
  applied: boolean;
  parentTables: string[];
  references: TableMeta["references"];
}

export interface TableInfo extends TableListItem {
  fields: SchemaField[];
  /** id, created_at, ... — real columns, offered but hidden by default. */
  systemFields: SchemaField[];
  /** Row Details layout from the schema file's breaks; empty = none (legacy groups apply). */
  layout: LayoutEntry[];
  /** What other plugins' patches add, laid out by their own breaks (lib/layout.addPatchTabs). */
  patches: { plugin: string; fields: string[]; layout: LayoutEntry[] }[];
}

export function listItemOf(m: TableMeta): TableListItem {
  return {
    table: m.table,
    stem: m.name,
    plugin: m.plugin,
    system: m.system,
    child: m.child,
    audit: m.audit,
    readOnly: m.read_only,
    applied: m.applied,
    parentTables: m.parent_tables ?? [],
    references: m.references,
  };
}

/** The server's null becomes the absent value the field components expect. */
export function fieldOf(f: FieldMeta): SchemaField {
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    required: f.required,
    unique: f.unique,
    primary_key: f.primary_key,
    length: f.length ?? undefined,
    precision: f.precision ?? undefined,
    scale: f.scale ?? undefined,
    default: f.default ?? undefined,
    auto_generate: f.auto_generate || undefined,
    options: f.options ?? undefined,
    target: f.target ?? undefined,
    target_field: f.target_field ?? undefined,
    list: f.list,
    group: f.group ?? undefined,
  };
}

export function tableInfoOf(meta: TableListItem, schema: TableSchema): TableInfo {
  return {
    ...meta,
    // A TABLE field is a link to child rows, not a column of this table.
    fields: schema.fields.map(fieldOf),
    // A child table's own columns, parent and position, are what its list is about, so they show by default.
    systemFields: schema.system_fields
      .filter((f) => f.name !== "id" && f.name !== "_state")
      .map((f) => {
        if (!meta.child || (f.name !== "parent" && f.name !== "idx")) return { ...fieldOf(f), list: false };
        return f.name === "parent" ? { ...fieldOf(f), list: true, required: true, parents: meta.parentTables } : { ...fieldOf(f), list: true };
      }),
    layout: schema.layout ?? [],
    patches: schema.patches ?? [],
  };
}

/** Every table the Data Browser may show, plus the raw metas (REFERENCE targets, inbound links). */
export function useTableList() {
  const q = useQuery({ queryKey: keys.tableMeta, queryFn: tables.meta, staleTime: 60_000 });
  const metas = q.data;
  const items = useMemo(() => (metas ?? []).map(listItemOf).sort((a, b) => a.plugin.localeCompare(b.plugin) || a.table.localeCompare(b.table)), [metas]);
  return { metas: metas ?? [], items, loading: q.isPending, error: q.error as Error | null, refetch: q.refetch };
}

/** One table with its fields. `undefined` while loading, or when `table` is not in the list. */
export function useTable(table: string | null) {
  const list = useTableList();
  const item = table ? list.items.find((t) => t.table === table) : undefined;
  const schema = useQuery({
    queryKey: keys.tableSchema(table ?? ""),
    queryFn: () => tables.schema(table!),
    enabled: !!item,
    staleTime: 60_000,
  });
  const info = useMemo(() => (item && schema.data ? tableInfoOf(item, schema.data) : undefined), [item, schema.data]);
  return {
    table: info,
    listed: !!item,
    listLoading: list.loading,
    loading: list.loading || (!!item && schema.isPending),
    error: (schema.error as Error | null) ?? list.error,
    refetch: schema.refetch,
  };
}
