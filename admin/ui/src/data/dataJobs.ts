import { useQuery } from "@tanstack/react-query";
import { dataJobs } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { DataJob, DataJobRow, ExportJobSettings, ImportJobSettings } from "@/api/types";

/* Import / export jobs as the page and the sidebar read them. */

export type JobStatus = DataJob["status"];

/** Still moving by itself: the page polls while one of these exists. */
export const isLive = (status: JobStatus) => status === "Running" || status === "Queued";
/** Waiting for a person (an import that has been checked and not yet written). */
export const needsReview = (status: JobStatus) => status === "PendingReview";

export const LIVE_STATUSES = "Queued,Running";
export const ATTENTION_STATUSES = "PendingReview,Failed,CompletedWithErrors";
/** What the "in progress" strip shows: moving, or waiting for a decision. */
export const OPEN_STATUSES = "Queued,Running,PendingReview";

export const POLL_MS = 4000;

export const importSettings = (j: Pick<DataJobRow, "direction" | "settings">) => (j.direction === "Import" ? (j.settings as ImportJobSettings) : null);
export const exportSettings = (j: Pick<DataJobRow, "direction" | "settings">) => (j.direction === "Export" ? (j.settings as ExportJobSettings) : null);

export interface JobFigures {
  /** Rows in the file (import) or matching rows (export); null until the job has counted. */
  total: number | null;
  /** Rows handled so far, good or bad. */
  done: number;
  /** Rows written to the table (import) or to the file (export). */
  written: number;
  failed: number;
}

/** `stats` is shaped by direction and may be missing keys; read it without trusting it. */
export function figures(j: Pick<DataJobRow, "direction" | "stats">): JobFigures {
  const s = j.stats;
  if (!s) return { total: null, done: 0, written: 0, failed: 0 };
  if (j.direction === "Export") return { total: s.total ?? null, done: s.processed ?? 0, written: s.processed ?? 0, failed: 0 };
  const written = s.succeeded ?? 0;
  const failed = s.failed ?? 0;
  return { total: s.total ?? null, done: written + failed, written, failed };
}

export const progressOf = (j: Pick<DataJobRow, "direction" | "stats">) => {
  const f = figures(j);
  return f.total ? Math.min(1, f.done / f.total) : 0;
};

/** How many jobs are in each status; refreshed often while anything is in flight. */
export function useJobCounts() {
  return useQuery({
    queryKey: keys.dataJobCounts,
    queryFn: dataJobs.counts,
    refetchInterval: (q) => {
      const c = q.state.data?.counts;
      return c && c.Queued + c.Running > 0 ? POLL_MS : 30_000;
    },
    staleTime: 2_000,
  });
}
