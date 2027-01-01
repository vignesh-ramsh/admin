import { useEffect, useState } from "react";
import { ArrowUpRight, Loader2, Paperclip, Plus, Trash2 } from "lucide-react";
import { filer, rows as rowsApi } from "@/api/endpoints";
import { actionError } from "@/api/errors";
import { absoluteUrl } from "../../data/files";
import { FILES_TABLE, fileName } from "../../data/fileNames";
import { rememberNames, shortId, useRefLabelVersion } from "../../data/refs";
import { Button, IconButton } from "../../ui/Button";
import { Input } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { FilePicker } from "./pickers";
import { TABLE_MAX_H } from "./tableBox";

/* A MULTIFILE field is a list of {"label", "fileid"}: shown and edited as a table with the headers Label and File.
   The File of every row is always a Filer file: it is chosen from the files already uploaded (or uploaded on the
   spot) by the same picker a File field uses, never typed in. */

export interface FileEntry {
  label: string;
  fileid: string | null;
}

/** The rows of a stored value (an array, or its JSON text), whatever shape it arrived in. */
export function entriesOf(v: unknown): FileEntry[] {
  let value = v;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return []; }
  }
  if (!Array.isArray(value)) return [];
  return value.map((e: { label?: unknown; fileid?: unknown } | null) => ({
    label: e?.label === null || e?.label === undefined ? "" : String(e.label),
    fileid: e?.fileid ? String(e.fileid) : null,
  }));
}

/** What gets saved: rows that are completely empty are dropped, and no rows at all is "no value". */
export function cleanEntries(v: unknown): { label: string; fileid: string | null }[] | null {
  const kept = entriesOf(v).filter((e) => e.label.trim() || e.fileid).map((e) => ({ label: e.label.trim(), fileid: e.fileid }));
  return kept.length ? kept : null;
}

const TH = "sticky top-0 z-10 bg-sunken px-2 py-1.5 text-left text-[12px] font-medium text-text-muted shadow-[0_1px_0_var(--border)]";

/** The file's name, fetched once when it is not already known. */
function useFileName(fileid: string | null): string | null {
  useRefLabelVersion();
  useEffect(() => {
    if (fileid && !fileName(fileid)) {
      rowsApi
        .list({ table: FILES_TABLE, filters: { file_id: { eq: fileid } }, limit: 1, with_total: false })
        .then(({ rows }) => { if (rows[0]) rememberNames(FILES_TABLE, [[fileid, String(rows[0].original_filename ?? fileid)]]); })
        .catch(() => undefined); // the file id stays as its name
    }
  }, [fileid]);
  return fileid ? fileName(fileid) ?? shortId(fileid) : null;
}

/** A file's name as a link that opens the file (the link is made only now, when it is clicked). `compact`: an icon
 *  alone, beside a control that already shows the name. */
function FileLink({ fileid, compact }: { fileid: string; compact?: boolean }) {
  const toast = useToast();
  const name = useFileName(fileid);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const r = await filer.url(fileid);
      const a = document.createElement("a");
      a.href = absoluteUrl(r.url);
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.click();
    } catch (e) {
      toast.error("Could not open the file", actionError(e));
    } finally {
      setBusy(false);
    }
  };
  if (compact) return <IconButton label={`Open ${name}`} icon={busy ? <Loader2 size={14} className="animate-spin" /> : <ArrowUpRight size={14} />} onClick={() => void open()} />;
  return (
    <button type="button" onClick={() => void open()} title={`Open ${name}`} className="inline-flex max-w-full items-center gap-1.5 text-left text-accent-700 hover:underline dark:text-accent-300">
      {busy ? <Loader2 size={13} className="shrink-0 animate-spin" /> : <Paperclip size={13} className="shrink-0" />}
      <span className="truncate">{name}</span>
    </button>
  );
}

/** Read-only: the Label and File of each row. */
export function MultiFileView({ value }: { value: unknown }) {
  const rows = entriesOf(value);
  return (
    <div className={`scrollbar-thin overflow-y-auto rounded-lg border border-border bg-surface ${TABLE_MAX_H}`}>
      <table className="w-full table-fixed border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-border bg-sunken">
            <th className={`${TH} w-9 text-right max-sm:hidden`}>#</th>
            <th className={TH}>Label</th>
            <th className={TH}>File</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={3} className="px-3 py-3 text-text-faint">No files.</td></tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border last:border-b-0">
              <td className="px-2 py-2 text-right text-[12px] text-text-faint tnum max-sm:hidden">{i + 1}</td>
              <td className={`truncate px-2 py-2 ${r.label ? "" : "text-text-faint"}`}>{r.label || "—"}</td>
              <td className="truncate px-2 py-2">{r.fileid ? <FileLink fileid={r.fileid} /> : <span className="text-text-faint">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The form control: one row per file, a Label box and a Filer file picker, with rows added and removed in place. */
export function MultiFileEditor({ id, value, onChange, invalid }: { id: string; value: unknown; onChange: (v: FileEntry[]) => void; invalid?: boolean }) {
  const rows = entriesOf(value);
  const update = (i: number, patch: Partial<FileEntry>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div id={id} className={`overflow-hidden rounded-lg border bg-surface ${invalid ? "border-danger" : "border-border"}`}>
      <div className={`scrollbar-thin overflow-y-auto ${TABLE_MAX_H}`}>
      <table className="w-full table-fixed border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-border bg-sunken">
            <th className={`${TH} w-9 text-right max-sm:hidden`}>#</th>
            <th className={TH}>Label</th>
            <th className={TH}>File</th>
            <th className={`${TH} w-11`}><span className="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={4} className="px-3 py-3 text-text-faint">No files yet.</td></tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border align-top last:border-b-0">
              <td className="px-2 py-2.5 text-right text-[12px] text-text-faint tnum max-sm:hidden">{i + 1}</td>
              <td className="px-1.5 py-1.5">
                <Input id={`${id}-label-${i}`} aria-label={`Label of file ${i + 1}`} value={r.label} placeholder="Label" onChange={(e) => update(i, { label: e.target.value })} />
              </td>
              <td className="px-1.5 py-1.5">
                <div className="flex items-center gap-1">
                  <div className="min-w-0 flex-1"><FilePicker id={`${id}-file-${i}`} value={r.fileid} onChange={(v) => update(i, { fileid: v })} invalid={invalid && !r.fileid && r.label.trim() !== ""} required /></div>
                  {r.fileid && <FileLink fileid={r.fileid} compact />}
                </div>
              </td>
              <td className="px-1 py-1.5 text-center">
                <IconButton label={`Remove file ${i + 1}`} icon={<Trash2 size={14} />} onClick={() => onChange(rows.filter((_, k) => k !== i))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div className="border-t border-border bg-sunken/50 px-2 py-1.5">
        <Button size="xs" variant="ghost" icon={<Plus size={13} />} onClick={() => onChange([...rows, { label: "", fileid: null }])}>Add a file</Button>
      </div>
    </div>
  );
}
