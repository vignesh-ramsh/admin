import { useFileCounts } from "../data/files";
import { useJobStats } from "../data/jobs";
import { useJobCounts } from "../data/dataJobs";
import type { Page } from "../data/workspace";

export interface NavBadge { n: string; tone: "accent" | "danger"; title: string }

/** Live counts for the sidebar: work in flight, or something that broke. */
export function useNavBadges(): Partial<Record<Page, NavBadge>> {
  const jobCounts = useJobCounts().data?.counts;
  const jobStats = useJobStats().data;
  const fileCounts = useFileCounts().data;
  const out: Partial<Record<Page, NavBadge>> = {};
  if (jobCounts) {
    const live = jobCounts.Queued + jobCounts.Running;
    const review = jobCounts.PendingReview;
    if (live + review) out["data-jobs"] = { n: String(live + review), tone: "accent", title: [live && `${live} import/export in progress`, review && `${review} import waiting for review`].filter(Boolean).join(", ") };
  }
  const failed = jobStats?.failed_24h ?? 0;
  if (failed) out.jobs = { n: String(failed), tone: "danger", title: `${failed} failed runs in the last 24 hours` };
  const infected = fileCounts?.by_status.infected ?? 0;
  if (infected) out.files = { n: String(infected), tone: "danger", title: `${infected} infected uploads` };
  return out;
}
