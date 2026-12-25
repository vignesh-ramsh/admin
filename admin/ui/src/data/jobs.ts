import { useQuery } from "@tanstack/react-query";
import { jobs } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { JobRun, RunStatus } from "@/api/types";
import type { Tone } from "../ui/Badge";

/* What the Jobs page and the sidebar badge share about runs. */

export const RUN_TONE: Record<RunStatus, Tone> = { success: "success", failed: "danger", Running: "accent", Queued: "neutral", cancelled: "warning" };
export const RUN_LABEL: Record<RunStatus, string> = { success: "Succeeded", failed: "Failed", Running: "Running", Queued: "Queued", cancelled: "Cancelled" };
/** A finished run's bar in the charts. */
export const runBar = (r: Pick<JobRun, "status">) => (r.status === "failed" ? "bg-danger" : r.status === "cancelled" ? "bg-warning" : inFlight(r) ? "animate-pulse bg-accent-action" : "bg-success/70");
export const POLL_MS = 5_000;

/** When a run began, or was queued if no worker has taken it yet. */
export const whenOf = (r: { started_at: string | null; queued_at?: string | null }) => r.started_at ?? r.queued_at ?? null;

/** The last line of a traceback: what actually went wrong. */
export const lastLine = (error: string | null) => error?.split("\n").filter((l) => l.trim()).pop() ?? "";

export const inFlight = (r: Pick<JobRun, "status">) => r.status === "Running" || r.status === "Queued";

/** Tiles, filter counts and the sidebar badge. Refreshes quickly while anything is queued or running. */
export function useJobStats() {
  return useQuery({
    queryKey: keys.jobStats,
    queryFn: jobs.stats,
    refetchInterval: (q) => {
      const c = q.state.data?.counts;
      return c && c.Queued + c.Running > 0 ? POLL_MS : 30_000;
    },
    staleTime: 2_000,
  });
}
