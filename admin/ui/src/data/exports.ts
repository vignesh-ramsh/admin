import { useQueryClient } from "@tanstack/react-query";
import { dataJobs } from "@/api/endpoints";
import { keys } from "@/api/query";
import { followExport } from "../lib/followExport";
import { useToast } from "../ui/Toast";

/** Downloads a file without leaving the page. A link rather than a change of address: that would ask about unsaved
 *  changes first, and would replace the page with an error if the link did not work. */
export function saveFile(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.append(a);
  a.click();
  a.remove();
}

/** After this long the person may be elsewhere, and the browser may ask before it downloads: the message stays. */
const LONG_MS = 30_000;

/** Starts an export and downloads its file when it is ready. The promise is for the start alone; the wait goes on by
 *  itself, also on another page of the console. Only the tab that started the export downloads it. */
export function useExport() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => void Promise.all([["data-jobs"], ["data-job"], keys.dataJobCounts].map((queryKey) => qc.invalidateQueries({ queryKey })));

  const follow = async (id: string, what: string) => {
    const started = Date.now();
    const message = toast.busy("Preparing export…", `${what}. It downloads when it's ready.`);
    const result = await followExport(() => dataJobs.get(id));
    refresh();
    if (result.end === "ready") {
      saveFile(result.url);
      // The first link may be used up or expired by the time of a click, so the button asks for a new one.
      const again = () => void dataJobs.get(id).then((j) => (j.download_url ? saveFile(j.download_url) : Promise.reject(new Error("no file")))).catch(() => toast.error("Could not download the file", "Open Import / Export and try again."));
      message.done({ kind: "success", title: "Export downloaded", detail: what, action: { label: "Download again", run: again }, stay: Date.now() - started > LONG_MS });
    } else if (result.end === "failed") {
      message.done({ kind: "error", title: "The export failed", detail: result.reason ?? `${what}. See Import / Export.`, stay: true });
    } else {
      message.done({ kind: "info", title: result.scanning ? "Still waiting for the virus scan" : "Could not follow the export", detail: "You'll find the file under Import / Export.", stay: true });
    }
  };

  return async (p: Parameters<typeof dataJobs.startExport>[0], rows?: string) => {
    const job = await dataJobs.startExport(p);
    refresh();
    void follow(job.id, `${p.table} · ${p.format.toUpperCase()}${rows ? ` · ${rows}` : ""}`);
    return job;
  };
}
