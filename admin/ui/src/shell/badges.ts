import { NOW } from "../lib/format";
import { filesStore, logStore } from "../data/admin";
import { useJobCounts } from "../data/dataJobs";
import type { Page } from "../data/workspace";

export interface NavBadge { n: string; tone: "accent" | "danger"; title: string }

/** Live counts for the sidebar: work in flight, or something that broke. */
export function useNavBadges(): Partial<Record<Page, NavBadge>> {
  const jobCounts = useJobCounts().data?.counts;
  const log = logStore.use();
  const files = filesStore.use();
  const out: Partial<Record<Page, NavBadge>> = {};
  if (jobCounts) {
    const live = jobCounts.Queued + jobCounts.Running;
    const review = jobCounts.PendingReview;
    if (live + review) out["data-jobs"] = { n: String(live + review), tone: "accent", title: [live && `${live} import/export in progress`, review && `${review} import waiting for review`].filter(Boolean).join(", ") };
  }
  const failed = log.filter((r) => r.status === "failed" && NOW.getTime() - new Date(r.started_at).getTime() < 86400000).length;
  if (failed) out.jobs = { n: String(failed), tone: "danger", title: `${failed} failed runs in the last 24 hours` };
  const infected = files.filter((f) => f.status === "infected").length;
  if (infected) out.files = { n: String(infected), tone: "danger", title: `${infected} infected uploads` };
  return out;
}
