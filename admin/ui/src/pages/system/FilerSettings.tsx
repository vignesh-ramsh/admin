import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CircleAlert, Loader2, RefreshCw, ShieldCheck, ShieldX } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { filer } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import { MB, useFilerSettings, type FilerForm } from "../../data/files";
import { Button } from "../../ui/Button";
import { Input, Switch } from "../../ui/Inputs";
import { useToast } from "../../ui/Toast";
import { ChipsInput } from "../access/common";
import { EmptyState, Section } from "../kit";

type Draft = Partial<FilerForm>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const mbText = (bytes: number) => (bytes > 0 ? String(Math.round((bytes / MB) * 100) / 100) : "");
const wait = (seconds: number) => (seconds >= 3600 ? `${Math.round(seconds / 3600)} h` : seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${seconds} s`);

export function SettingsTab() {
  const toast = useToast();
  const qc = useQueryClient();
  const { query, form: saved, readOnly } = useFilerSettings();
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState(false);
  const av = useQuery({ queryKey: keys.filerAntivirus, queryFn: filer.antivirus, staleTime: 30_000 });

  if (query.isError) return <EmptyState icon={<CircleAlert size={20} />} title="Could not load the settings" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{loadError(query.error)}</EmptyState>;
  if (!saved) return <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the settings…</p>;

  const d: FilerForm = { ...saved, ...draft };
  const changed = (Object.keys(draft) as (keyof FilerForm)[]).filter((k) => !same(draft[k], saved[k]));
  const dirty = changed.length > 0;
  const set = (p: Draft) => setDraft((x) => ({ ...x, ...p }));
  const locked = (key: keyof FilerForm) => readOnly.has(key);

  const wire = (values: Draft): Record<string, string | boolean> => {
    const out: Record<string, string | boolean> = {};
    for (const [key, value] of Object.entries(values)) out[key] = Array.isArray(value) ? value.join(", ") : typeof value === "number" ? String(value) : (value as string | boolean);
    return out;
  };
  const write = async (values: Draft) => {
    await filer.saveSettings(wire(values));
    await qc.invalidateQueries({ queryKey: keys.filerSettings });
    void qc.invalidateQueries({ queryKey: keys.filerAntivirus });
  };
  const save = async () => {
    const values = Object.fromEntries(changed.map((k) => [k, d[k]])) as Draft;
    const before = Object.fromEntries(changed.map((k) => [k, saved[k]])) as Draft;
    setSaving(true);
    try {
      await write(values);
      setDraft({});
      toast.success("File settings saved", undefined, { label: "Undo", run: () => void write(before).catch((e) => toast.error("Could not undo", actionError(e))) });
    } catch (e) {
      toast.error("Could not save the file settings", actionError(e));
    } finally {
      setSaving(false);
    }
  };
  const row = (title: string, hint: string, control: React.ReactNode) => (
    <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex-1"><p className="text-[13.5px] font-medium">{title}</p><p className="text-[12.5px] text-text-faint">{hint}</p></div>
      <div className="sm:w-[300px] sm:shrink-0">{control}</div>
    </div>
  );
  const serverOnly = (key: keyof FilerForm) => (locked(key) ? " It can only be changed on the server." : "");
  const numberField = (key: "filer_purge_after_days", unit: string) => (
    <Input inputMode="numeric" disabled={locked(key)} value={String(d[key])} onChange={(e) => set({ [key]: Number(e.target.value.replace(/\D/g, "")) || 0 })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">{unit}</span>} />
  );
  const status = av.data;

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Section title="Antivirus">
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-card">
          {av.isError ? (
            <>
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-sunken text-text-faint"><CircleAlert size={19} /></span>
              <div className="min-w-0 flex-1"><p className="text-[13.5px] font-medium">Could not check the scanner</p><p className="text-[12.5px] text-text-faint">{loadError(av.error)}</p></div>
            </>
          ) : !status ? (
            <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Checking the scanner…</p>
          ) : (
            <>
              <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${status.connected ? "bg-success-bg text-success" : "bg-danger-bg text-danger"}`}>{status.connected ? <ShieldCheck size={19} /> : <ShieldX size={19} />}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium">{status.connected ? `${status.engine} is connected` : `${status.engine} is not answering`}</p>
                <p className="text-[12.5px] text-text-faint">{status.version ? `${status.version} · ` : ""}<span className="font-mono">{status.socket}</span></p>
                {status.pending_scans > 0 && <p className={`text-[12.5px] ${status.connected ? "text-text-faint" : "text-warning"}`}>{status.pending_scans} {status.pending_scans === 1 ? "file is" : "files are"} waiting for a verdict{status.oldest_pending_seconds ? `, the oldest for ${wait(status.oldest_pending_seconds)}` : ""}.</p>}
              </div>
            </>
          )}
          <Button size="sm" disabled={av.isFetching} icon={av.isFetching ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} onClick={() => void av.refetch()}>Check again</Button>
        </div>
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Scan public uploads", `Files anyone with a link can open.${serverOnly("filer_scan_public")}`, <Switch checked={d.filer_scan_public} disabled={locked("filer_scan_public")} onChange={(v) => set({ filer_scan_public: v })} label="Scan public uploads" />)}
          {row("Scan private uploads", `Served only through signed links.${serverOnly("filer_scan_private")}`, <Switch checked={d.filer_scan_private} disabled={locked("filer_scan_private")} onChange={(v) => set({ filer_scan_private: v })} label="Scan private uploads" />)}
          {row("ClamAV socket", `Unix socket or host:port of clamd.${serverOnly("filer_clamav_socket")}`, <Input mono disabled={locked("filer_clamav_socket")} value={d.filer_clamav_socket} onChange={(e) => set({ filer_clamav_socket: e.target.value })} />)}
        </div>
        {(!d.filer_scan_public || !d.filer_scan_private) && <p className="flex items-start gap-2 text-[12.5px] text-warning"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> Unscanned files are served as soon as they're uploaded.</p>}
      </Section>
      <Section title="Uploads">
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Largest upload", `Per file. Empty means the most the database can record. The web server's own body limit must allow it too.${serverOnly("filer_max_upload_bytes")}`, <Input inputMode="decimal" disabled={locked("filer_max_upload_bytes")} value={mbText(d.filer_max_upload_bytes)} onChange={(e) => set({ filer_max_upload_bytes: Math.round((Number(e.target.value.replace(/[^\d.]/g, "")) || 0) * MB) })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">MB</span>} />)}
          {row("Allowed types", `Exact media types, such as application/pdf. An empty list refuses every upload.${serverOnly("filer_allowed_content_types")}`, <ChipsInput value={d.filer_allowed_content_types} onChange={(v) => set({ filer_allowed_content_types: v })} placeholder="application/pdf" validate={(v) => /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(v) || "Use type/subtype, e.g. application/pdf. A * isn't accepted."} />)}
          {row("Check the real type", `Compare the bytes to the claimed type, so a renamed .exe can't pass as a PDF.${serverOnly("filer_verify_content_type")}`, <Switch checked={d.filer_verify_content_type} disabled={locked("filer_verify_content_type")} onChange={(v) => set({ filer_verify_content_type: v })} label="Verify content type" />)}
          {row("Allow public uploads", `Off means every new file is private.${serverOnly("filer_allow_public_uploads")}`, <Switch checked={d.filer_allow_public_uploads} disabled={locked("filer_allow_public_uploads")} onChange={(v) => set({ filer_allow_public_uploads: v })} label="Allow public uploads" />)}
        </div>
        {d.filer_allowed_content_types.length === 0 && <p className="flex items-start gap-2 text-[12.5px] text-warning"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> No type is allowed, so nothing can be uploaded.</p>}
      </Section>
      <Section title="Retention">
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Purge deleted files after", `Deleted files are removed from storage nightly once they are this old.${serverOnly("filer_purge_after_days")}`, numberField("filer_purge_after_days", "days"))}
        </div>
      </Section>
      {dirty && (
        <div className="sticky bottom-4 z-20 flex animate-slide-up items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-float">
          <span className="flex-1 text-[13px] font-medium">Unsaved changes</span>
          <Button variant="ghost" disabled={saving} onClick={() => setDraft({})}>Discard</Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      )}
      <p className="text-[12.5px] text-text-faint">These are the <span className="font-mono">filer_*</span> settings in friendly units. Passwords and keys for a storage are not here: they are set on the server.</p>
    </div>
  );
}
