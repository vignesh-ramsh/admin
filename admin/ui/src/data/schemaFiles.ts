import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { SchemaFileContent } from "@/api/types";
import { schemaFiles as api } from "@/api/endpoints";
import { keys } from "@/api/query";
import { physicalName } from "../lib/fieldTypes";

/* The schema files the Schema Builder works on: the real ones, read from the plugins' schemas/ and
   patches/ folders (admin.list_schema_workspace). A draft (see pages/schema) is a SchemaFile that has not
   been written yet. */

export interface SchemaFile {
  plugin: string;
  kind: "schemas" | "patches";
  /** The file's name without .json: "employee". For a patch, the table it patches. */
  name: string;
  content: SchemaFileContent;
  /** false = written to disk but never migrated (for a patch: its base table is not migrated). */
  applied: boolean;
  /** Managed by its own screen of the console, so not editable here. */
  readOnly?: boolean;
}

export const fileKey = (f: Pick<SchemaFile, "plugin" | "kind" | "name">) => `${f.plugin}/${f.kind}/${f.name}`;

/** The physical table a file declares or patches. */
export const tableName = (f: Pick<SchemaFile, "kind" | "name">) => (f.kind === "schemas" && f.name.startsWith("_") ? f.name : physicalName(f.name));

export interface SchemaWorkspace {
  files: SchemaFile[];
  /** Physical tables whose file on disk differs from the database (a migration is waiting). */
  pending: Set<string>;
  loading: boolean;
  error: Error | null;
  reload: () => void;
}

export function useSchemaWorkspace(): SchemaWorkspace {
  const query = useQuery({
    queryKey: keys.schemaWorkspace,
    queryFn: api.workspace,
    staleTime: 15_000,
  });
  const plan = useQuery({ queryKey: keys.plan, queryFn: () => api.plan(), staleTime: 15_000 });

  const files = useMemo<SchemaFile[]>(
    () =>
      (query.data?.files ?? []).map((f) => ({ plugin: f.plugin, kind: f.kind, name: f.name, content: f.content, applied: f.applied, readOnly: f.read_only })),
    [query.data],
  );
  const pending = useMemo(() => new Set((plan.data?.ops ?? []).filter((o) => !o.maintenance).map((o) => o.table)), [plan.data]);
  return { files, pending, loading: query.isPending, error: query.error, reload: () => void query.refetch() };
}

/** Write a file and migrate its table, in that order. Throws the server's message if either step is refused. */
export async function saveAndApply(file: Pick<SchemaFile, "plugin" | "kind" | "name">, content: SchemaFileContent) {
  const save = file.kind === "patches" ? api.savePatch : api.saveSchema;
  await save(file.plugin, file.name, content);
  const apply = file.kind === "patches" ? api.applyPatch : api.applySchema;
  return apply(file.plugin, file.name, true);
}
