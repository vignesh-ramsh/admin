/* Waits for an export's file. The export is a background job on the server, so the page asks about it until the file
   can be downloaded. */

export interface ExportState {
  status: string;
  error: string | null;
  download_url: string | null;
  scan_pending: boolean;
}

export type ExportEnd =
  | { end: "ready"; url: string }
  | { end: "failed"; reason: string | null }
  /** Not known here: the server stopped answering, or the virus scan takes too long. The job itself goes on. */
  | { end: "unknown"; scanning: boolean };

/** Failed checks in a row before giving up: about a minute, enough for a restart of the server. */
const MAX_ERRORS = 20;
/** How long to wait for the virus scan of a finished file. A file it refused stays "pending" for good. */
const MAX_SCAN_MS = 5 * 60_000;

/** Quick at first (most exports take a moment), then slower. */
const pause = (waited: number) => (waited < 3_000 ? 500 : waited < 60_000 ? 1_000 : 3_000);

export async function followExport(
  check: () => Promise<ExportState>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<ExportEnd> {
  let waited = 0;
  let scanned = 0;
  let errors = 0;
  for (;;) {
    let ms = pause(waited);
    await sleep(ms);
    waited += ms;
    let job: ExportState;
    try {
      job = await check();
      errors = 0;
    } catch (e) {
      const status = (e as { status?: number }).status;
      // Deleted from the list, or signed out: asking again cannot help.
      if (status === 401 || status === 403 || status === 404 || ++errors >= MAX_ERRORS) return { end: "unknown", scanning: false };
      ms = 3_000 - ms;
      if (ms > 0) await sleep(ms);
      waited += Math.max(0, ms);
      continue;
    }
    if (job.status === "Failed") return { end: "failed", reason: job.error };
    if (job.status !== "Completed") continue;
    if (job.download_url) return { end: "ready", url: job.download_url };
    if (!job.scan_pending) return { end: "failed", reason: "The file is no longer available." };
    scanned += ms;
    if (scanned >= MAX_SCAN_MS) return { end: "unknown", scanning: true };
  }
}
