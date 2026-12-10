import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./client";

/* One cache for the whole console. Lists are cheap to refetch and an
   administrator expects to see current data, so entries go stale quickly; the
   cache is there to share one request between screens and to make going back
   instant, not to hide changes. A 4xx is a real answer (no such table,
   forbidden): retrying it only delays the message. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

/** Every query key in one place, so a write can name what it made stale. */
export const keys = {
  tableMeta: ["table-meta"] as const,
  tableSchema: (table: string) => ["table-schema", table] as const,
  rows: (table: string) => ["rows", table] as const,
  rowsQuery: (table: string, query: unknown) => ["rows", table, query] as const,
  row: (table: string, id: string) => ["row", table, id] as const,
  audit: (table: string, id: string) => ["audit", table, id] as const,
  views: (table: string) => ["views", table] as const,
  dataJobs: (filter: unknown) => ["data-jobs", filter] as const,
  dataJob: (id: string) => ["data-job", id] as const,
  dataJobErrors: (id: string) => ["data-job-errors", id] as const,
  trashList: (filter: unknown) => ["trash", filter] as const,
  trashRow: (id: string) => ["trash-row", id] as const,
  trashTables: ["trash-tables"] as const,
  dataJobCounts: ["data-job-counts"] as const,
  schemaFiles: (plugin: string) => ["schema-files", plugin] as const,
  schemaFile: (plugin: string, kind: string, name: string) => ["schema-file", plugin, kind, name] as const,
  impact: (table: string, draft: string) => ["schema-impact", table, draft] as const,
  plan: ["migration-plan"] as const,
  schemaWorkspace: ["schema-workspace"] as const,
  refLabels: ["ref-labels"] as const,
  trash: ["trash"] as const,
  health: ["health"] as const,
  users: (filter: unknown) => ["users", filter] as const,
  user: (id: string) => ["user", id] as const,
  userCounts: ["user-counts"] as const,
  userSessions: (email: string) => ["user-sessions", email] as const,
  userKeys: (email: string) => ["user-keys", email] as const,
  roles: (q: string) => ["roles", q] as const,
  roleMembers: (role: string) => ["role-members", role] as const,
  roleCandidates: (role: string, q: string) => ["role-candidates", role, q] as const,
  roleKeys: (role: string) => ["role-keys", role] as const,
  roleMemberCounts: ["role-member-counts"] as const,
  roleKeyCounts: ["role-key-counts"] as const,
  userEmails: ["user-emails"] as const,
  sessions: (filter: unknown) => ["sessions", filter] as const,
  sessionCounts: ["session-counts"] as const,
  accessKeys: (filter: unknown) => ["access-keys", filter] as const,
  keyCounts: ["key-counts"] as const,
  eventRegistry: ["event-registry"] as const,
  jobStats: ["job-stats"] as const,
  scheduledJobs: ["scheduled-jobs"] as const,
  jobLog: (filter: unknown) => ["job-log", filter] as const,
  jobRun: (id: string) => ["job-run", id] as const,
  settings: ["settings"] as const,
  filerFiles: (filter: unknown) => ["filer-files", filter] as const,
  filerCounts: ["filer-counts"] as const,
  filerUsage: (fileId: string) => ["filer-usage", fileId] as const,
  filerSettings: ["filer-settings"] as const,
  filerStorages: ["filer-storages"] as const,
  filerAntivirus: ["filer-antivirus"] as const,
  keyOwner: (id: string) => ["key-owner", id] as const,
};
