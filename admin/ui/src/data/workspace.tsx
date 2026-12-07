import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { SCHEMA_FILES, type SchemaFile } from "./schemas";

/* One in-memory "server" for the whole prototype: schema files as saved
   on disk, plus cross-page navigation. Applying a schema in Schema
   Builder changes what Data Browser shows — the two screens are one
   product, not two tools. */

export type Page =
  | "overview" | "data" | "data-jobs" | "schema" | "trash"
  | "users" | "roles" | "sessions" | "access-keys"
  | "files" | "jobs" | "settings";

const PAGES: Page[] = ["overview", "data", "data-jobs", "schema", "trash", "users", "roles", "sessions", "access-keys", "files", "jobs", "settings"];

export const fileKey = (f: Pick<SchemaFile, "plugin" | "kind" | "name">) => `${f.plugin}/${f.kind}/${f.name}`;

interface WorkspaceValue {
  page: Page;
  go: (p: Page) => void;
  files: SchemaFile[];
  saveFile: (file: SchemaFile, previousKey?: string) => void;
  deleteFile: (key: string) => void;
  dataTable: string | null;
  openTable: (table: string, rowId?: string | null, dialog?: "import" | "export" | null) => void;
  pendingRow: string | null;
  clearPendingRow: () => void;
  pendingDialog: "import" | "export" | null;
  clearPendingDialog: () => void;
  schemaKey: string | null;
  openSchema: (key: string | null) => void;
}

const Ctx = createContext<WorkspaceValue | null>(null);

function pageFromHash(): Page {
  const h = window.location.hash.replace(/^#/, "");
  return (PAGES as string[]).includes(h) ? (h as Page) : "data";
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<Page>(pageFromHash);
  const [files, setFiles] = useState<SchemaFile[]>(SCHEMA_FILES);
  const [dataTable, setDataTable] = useState<string | null>(() => stored("proto-data-table") ?? "employee");
  const [pendingRow, setPendingRow] = useState<string | null>(null);
  const [pendingDialog, setPendingDialog] = useState<"import" | "export" | null>(null);
  const [schemaKey, setSchemaKey] = useState<string | null>(() => stored("proto-schema-key") ?? "hr/schemas/Employee");

  useEffect(() => {
    const on = () => setPage(pageFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const go = useCallback((p: Page) => {
    setPage(p);
    if (window.location.hash !== `#${p}`) window.location.hash = p;
  }, []);

  const saveFile = useCallback((file: SchemaFile, previousKey?: string) => {
    setFiles((xs) => {
      const k = previousKey ?? fileKey(file);
      const i = xs.findIndex((x) => fileKey(x) === k);
      if (i === -1) return [...xs, file];
      const next = xs.slice();
      next[i] = file;
      return next;
    });
  }, []);

  const deleteFile = useCallback((key: string) => setFiles((xs) => xs.filter((x) => fileKey(x) !== key)), []);

  const openTable = useCallback(
    (table: string, rowId: string | null = null, dialog: "import" | "export" | null = null) => {
      setDataTable(table);
      store("proto-data-table", table);
      setPendingRow(rowId);
      setPendingDialog(dialog);
      go("data");
    },
    [go],
  );

  const openSchema = useCallback(
    (key: string | null) => {
      setSchemaKey(key);
      store("proto-schema-key", key);
      go("schema");
    },
    [go],
  );

  const value = useMemo(
    () => ({ page, go, files, saveFile, deleteFile, dataTable, openTable, pendingRow, clearPendingRow: () => setPendingRow(null), pendingDialog, clearPendingDialog: () => setPendingDialog(null), schemaKey, openSchema }),
    [page, go, files, saveFile, deleteFile, dataTable, openTable, pendingRow, pendingDialog, schemaKey, openSchema],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWorkspace outside WorkspaceProvider");
  return c;
}
