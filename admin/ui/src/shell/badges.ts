import { NOW } from "../lib/format";
import { filesStore, isLive, jobsStore, logStore } from "../data/admin";
import type { Page } from "../data/workspace";

export interface NavBadge { n: string; tone: "accent" | "danger"; title: string }

/** Live counts for the sidebar: work in flight, or something that broke. */
export function useNavBadges(): Partial<Record<Page, NavBadge>> {
  const jobs = jobsStore.use();
  const log = logStore.use();
  const files = filesStore.use();
  const out: Partial<Record<Page, NavBadge>> = {};
  const live = jobs.filter((j) => isLive(j.status)).length;
  if (live) out["data-jobs"] = { n: String(live), tone: "accent", title: `${live} import/export in progress` };
  const failed = log.filter((r) => r.status === "failed" && NOW.getTime() - new Date(r.started_at).getTime() < 86400000).length;
  if (failed) out.jobs = { n: String(failed), tone: "danger", title: `${failed} failed runs in the last 24 hours` };
  const infected = files.filter((f) => f.status === "infected").length;
  if (infected) out.files = { n: String(infected), tone: "danger", title: `${infected} infected uploads` };
  return out;
}
