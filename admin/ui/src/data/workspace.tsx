import { useCallback, useMemo, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { createContext, useContext, useState } from "react";
import { SCHEMA_FILES, type SchemaFile } from "./schemas";

/* Where the console is, and how pages send you somewhere else.

   The address bar is the source of truth: `/data/<table>/<row id | new>`,
   `/schema/<plugin>/<schemas|patches>/<name>`, `/health`, `/users`, ...
   Links, bookmarks and the back button all work, and a pop-up that is open on
   a row is just a longer URL.

   `files` below is still the in-memory sample set: it goes when the Schema
   Builder reads the real schema files (see data/schemaFiles.ts). */

export type Page =
  | "overview" | "data" | "data-jobs" | "schema" | "trash"
  | "users" | "roles" | "sessions" | "access-keys"
  | "files" | "jobs" | "settings";

export const PAGE_PATHS: Record<Page, string> = {
  overview: "/health",
  data: "/data",
  "data-jobs": "/data-jobs",
  schema: "/schema",
  trash: "/trash",
  users: "/users",
  roles: "/roles",
  sessions: "/sessions",
  "access-keys": "/access-keys",
  files: "/files",
  jobs: "/jobs",
  settings: "/settings",
};

export function pageFromPath(pathname: string): Page {
  const first = "/" + (pathname.split("/")[1] ?? "");
  return (Object.keys(PAGE_PATHS) as Page[]).find((p) => PAGE_PATHS[p] === first) ?? "overview";
}

export const fileKey = (f: Pick<SchemaFile, "plugin" | "kind" | "name">) => `${f.plugin}/${f.kind}/${f.name}`;

export interface TableFilterSeed {
  field: string;
  value: string;
}

/** The pop-up dialogs a link can open on a table. */
export type TableDialog = "import" | "export";

interface WorkspaceValue {
  page: Page;
  go: (p: Page) => void;
  files: SchemaFile[];
  saveFile: (file: SchemaFile, previousKey?: string) => void;
  deleteFile: (key: string) => void;
  /** The table in the address bar (`/data/<table>`), if any. */
  dataTable: string | null;
  /** The row in the address bar: an id, or "new". */
  dataRow: string | null;
  /** `filter` opens the table with one condition already set ("rows that point here"). */
  openTable: (table: string, rowId?: string | null, dialog?: TableDialog | null, filter?: TableFilterSeed | null) => void;
  /** "plugin/kind/name" of the schema file in the address bar, if any. */
  schemaKey: string | null;
  openSchema: (key: string | null) => void;
}

const Ctx = createContext<WorkspaceValue | null>(null);

const decode = (s: string | undefined) => (s ? decodeURIComponent(s) : null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [files, setFiles] = useState<SchemaFile[]>(SCHEMA_FILES);

  const page = pageFromPath(location.pathname);
  const parts = location.pathname.split("/").filter(Boolean);
  const dataTable = page === "data" ? decode(parts[1]) : null;
  const dataRow = page === "data" ? decode(parts[2]) : null;
  const schemaKey = page === "schema" && parts.length >= 4 ? parts.slice(1, 4).map(decodeURIComponent).join("/") : null;

  const go = useCallback((p: Page) => navigate(PAGE_PATHS[p]), [navigate]);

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
    (table: string, rowId: string | null = null, dialog: TableDialog | null = null, filter: TableFilterSeed | null = null) => {
      const path = `/data/${encodeURIComponent(table)}${rowId ? `/${encodeURIComponent(rowId)}` : ""}`;
      navigate(dialog ? `${path}?dialog=${dialog}` : path, filter ? { state: { filter } } : undefined);
    },
    [navigate],
  );

  const openSchema = useCallback(
    (key: string | null) => navigate(key ? `/schema/${key.split("/").map(encodeURIComponent).join("/")}` : "/schema"),
    [navigate],
  );

  const value = useMemo(
    () => ({ page, go, files, saveFile, deleteFile, dataTable, dataRow, openTable, schemaKey, openSchema }),
    [page, go, files, saveFile, deleteFile, dataTable, dataRow, openTable, schemaKey, openSchema],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWorkspace outside WorkspaceProvider");
  return c;
}
