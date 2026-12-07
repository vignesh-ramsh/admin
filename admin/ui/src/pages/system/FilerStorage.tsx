import { useState } from "react";
import { AlertTriangle, Box, Check, CircleAlert, Cloud, HardDrive, Loader2, Pencil, Plug, Plus, Star, Trash2 } from "lucide-react";
import { filer } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import type { FilerStorageEntry, FilerStorageTestResult } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatBytes, plural } from "../../lib/format";
import { useInvalidateFiles, useStorages } from "../../data/files";
import { Badge } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, Select, Switch } from "../../ui/Inputs";
import { Dialog } from "../../ui/Dialog";
import { Segmented } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Confirm, EmptyState, KV, Meter, Mono, Toolbar } from "../kit";

const KIND_ICON = { local: HardDrive, s3: Cloud, crate: Box };
const KIND_NAME = { local: "Local disk", s3: "S3", crate: "Crate" };

/** The fields a storage row has, without what the list adds (its files and bytes, whether it is built in). */
const rowValues = (s: FilerStorageEntry) => ({ title: s.title, kind: s.kind, endpoint: s.endpoint, bucket: s.bucket, region: s.region, key_id_ref: s.key_id_ref, secret_ref: s.secret_ref, redirect_always: s.redirect_always, redirect_over_mb: s.redirect_over_mb, uploads_enabled: s.uploads_enabled, options: s.options });

export function StorageTab() {
  const toast = useToast();
  const invalidate = useInvalidateFiles();
  const query = useStorages();
  const [testing, setTesting] = useState<Record<string, "busy" | FilerStorageTestResult>>({});
  const [edit, setEdit] = useState<FilerStorageEntry | "new" | null>(null);
  const [del, setDel] = useState<FilerStorageEntry | null>(null);

  if (query.isError) return <EmptyState icon={<CircleAlert size={20} />} title="Could not load the storages" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{loadError(query.error)}</EmptyState>;
  if (query.isPending) return <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the storages…</p>;

  const { storages, secret_keys: secretKeys } = query.data;
  const defaultTitle = query.data.default ?? "local";
  const totalBytes = storages.reduce((n, s) => n + s.bytes, 0) || 1;

  const test = async (s: FilerStorageEntry) => {
    setTesting((t) => ({ ...t, [s.title]: "busy" }));
    try {
      const r = await filer.testStorage(s.title);
      setTesting((t) => ({ ...t, [s.title]: r }));
    } catch (e) {
      setTesting((t) => { const { [s.title]: _gone, ...rest } = t; return rest; });
      toast.error(`Could not test ${s.title}`, actionError(e));
    }
  };
  const setUploads = async (s: FilerStorageEntry, on: boolean) => {
    try {
      await filer.saveStorage({ title: s.title, uploads_enabled: on });
      invalidate();
      toast.success(on ? "Uploads on" : "Uploads off", s.title);
    } catch (e) {
      toast.error(`Could not change ${s.title}`, actionError(e));
    }
  };
  const makeDefault = async (s: FilerStorageEntry) => {
    try {
      await filer.setDefaultStorage(s.title);
      invalidate();
      toast.success(`${s.title} is the default`, "New uploads go there.");
    } catch (e) {
      toast.error(`Could not make ${s.title} the default`, actionError(e));
    }
  };
  const remove = async (s: FilerStorageEntry) => {
    try {
      await filer.deleteStorage(s.title);
      invalidate();
      toast.success("Storage removed", s.title);
    } catch (e) {
      toast.error(`Could not delete ${s.title}`, actionError(e));
    }
    setDel(null);
  };

  return (
    <>
      <Toolbar right={<Button icon={<Plus size={14} />} onClick={() => setEdit("new")}>Add storage</Button>}>
        <p className="text-[13px] text-text-muted">New uploads go to the default. Existing files stay where they were written.</p>
      </Toolbar>
      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {storages.map((s) => {
          const Icon = KIND_ICON[s.kind];
          const t = testing[s.title];
          const isDefault = defaultTitle === s.title;
          return (
            <article key={s.title} className={cn("flex flex-col gap-4 rounded-xl border bg-surface p-4 shadow-card", isDefault ? "border-accent-500/60" : "border-border")}>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-muted"><Icon size={18} /></span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-[14px] font-semibold">{s.title}</span><Badge>{KIND_NAME[s.kind]}</Badge>{isDefault && <Badge tone="accent"><Star size={10} /> default</Badge>}{!s.uploads_enabled && <Badge tone="warning">uploads off</Badge>}</p>
                  <p className="mt-0.5 truncate font-mono text-[12px] text-text-faint">{s.built_in ? "Built in, on the server's disk" : `${s.endpoint || "default endpoint"}${s.bucket ? ` / ${s.bucket}` : ""}`}</p>
                </div>
                {!s.built_in && <IconButton size="xs" label="Edit" icon={<Pencil size={14} />} onClick={() => setEdit(s)} />}
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-[12.5px]"><span className="text-text-muted">{plural(s.files, "file")}</span><span className="tnum text-text-faint">{formatBytes(s.bytes)}</span></div>
                <Meter value={s.bytes / totalBytes} tone={isDefault ? "accent" : "neutral"} />
              </div>
              {!s.built_in && (
                <KV className="text-[12.5px]" items={[
                  ...(s.region ? [["Region", s.region] as [string, string]] : []),
                  ...(s.secret_ref ? [["Credentials", <span className="font-mono text-[12px]">{[s.key_id_ref, s.secret_ref].filter(Boolean).join(" · ")}</span>] as [string, React.ReactNode]] : []),
                  ["Downloads", s.redirect_always ? "Redirect to the storage" : s.redirect_over_mb ? `Redirect files over ${s.redirect_over_mb} MB` : "Streamed through the app"],
                ]} />
              )}
              {t && t !== "busy" && <p className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px]", t.ok ? "bg-success-bg text-success" : "bg-danger-bg text-danger")}>{t.ok ? <Check size={14} className="mt-0.5 shrink-0" /> : <CircleAlert size={14} className="mt-0.5 shrink-0" />}<span>{t.detail} <span className="opacity-70">({t.ms} ms)</span></span></p>}
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {!s.built_in && <label className="mr-auto flex items-center gap-2 text-[13px] text-text-muted"><Switch size="sm" checked={s.uploads_enabled} disabled={isDefault} onChange={(v) => void setUploads(s, v)} label="Accept uploads" />Uploads</label>}
                {s.built_in && <span className="mr-auto" />}
                <Button size="xs" variant="ghost" icon={t === "busy" ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />} disabled={t === "busy"} onClick={() => void test(s)}>Test</Button>
                {!isDefault && <Button size="xs" variant="ghost" icon={<Star size={13} />} disabled={!s.uploads_enabled} onClick={() => void makeDefault(s)}>Make default</Button>}
                {!s.built_in && !isDefault && <IconButton size="xs" label="Delete" icon={<Trash2 size={13} />} onClick={() => setDel(s)} />}
              </div>
            </article>
          );
        })}
      </div>
      {edit && <StorageDialog s={edit === "new" ? null : edit} secretKeys={secretKeys} onClose={() => setEdit(null)} />}
      {del && (del.files > 0 ? (
        <Confirm title={`${del.title} still holds files`} icon={<AlertTriangle size={16} />} confirm="OK" onConfirm={() => setDel(null)} onClose={() => setDel(null)}>
          <p>{plural(del.files, "file")} live there. Move or delete them first, a storage with files can't be removed. To stop using it meanwhile, turn its uploads off.</p>
        </Confirm>
      ) : (
        <Confirm title={`Delete ${del.title}?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Delete" danger onConfirm={() => void remove(del)} onClose={() => setDel(null)}>
          <p>It holds no files. The bucket itself and its secrets are left alone.</p>
        </Confirm>
      ))}
    </>
  );
}

const TITLE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;

function StorageDialog({ s, secretKeys, onClose }: { s: FilerStorageEntry | null; secretKeys: string[]; onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateFiles();
  const existing = (useStorages().data?.storages ?? []).map((x) => x.title);
  const [d, setD] = useState<FilerStorageEntry>(s ?? { title: "", kind: "s3", endpoint: "", bucket: "", region: "", key_id_ref: "", secret_ref: "", redirect_always: false, redirect_over_mb: 0, uploads_enabled: true, options: {}, built_in: false, files: 0, bytes: 0 });
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (p: Partial<FilerStorageEntry>) => { setServerError(null); setD((x) => ({ ...x, ...p })); };
  const crate = d.kind === "crate";
  const titleErr = !d.title || s ? null : d.title === "local" ? "That name is the built-in storage." : !TITLE.test(d.title) ? "2 to 40 characters: lowercase letters, digits and dashes." : existing.includes(d.title) ? "Already used." : null;
  const urlErr = d.endpoint && !/^https?:\/\/[^\s/]+/.test(d.endpoint) ? "Must start with http:// or https://." : null;
  const needs = crate ? !d.endpoint || !d.secret_ref : !d.bucket || !!d.key_id_ref !== !!d.secret_ref;
  const ok = !!d.title && !titleErr && !urlErr && !needs;
  const options = (current: string) => (current && !secretKeys.includes(current) ? [current, ...secretKeys] : secretKeys);

  const save = async () => {
    if (!ok || saving) return;
    setSaving(true);
    try {
      const values = rowValues(d);
      await filer.saveStorage(crate ? { ...values, bucket: "", region: "", key_id_ref: "" } : values);
      invalidate();
      toast.success(s ? "Storage saved" : `${d.title} added`, "Test it before making it the default.");
      onClose();
    } catch (e) {
      setServerError(actionError(e));
    } finally {
      setSaving(false);
    }
  };
  const secretSelect = (id: string, label: string, value: string, onChange: (v: string) => void, hint?: string) => (
    <Field label={label} htmlFor={id} hint={hint}><Select id={id} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{crate ? "Choose a secret" : "None (use the server's own)"}</option>{options(value).map((k) => <option key={k}>{k}</option>)}</Select></Field>
  );
  return (
    <Dialog title={s ? `Edit ${s.title}` : "Add storage"} icon={<Cloud size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok || saving} onClick={() => void save()}>{s ? "Save" : "Add storage"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Segmented label="Kind" value={d.kind === "local" ? "s3" : d.kind} onChange={(k) => !s && set({ kind: k })} items={[{ value: "s3", label: "S3-compatible" }, { value: "crate", label: "Crate vault" }]} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="s-title" error={titleErr} hint="Files record it; it can't change later."><Input id="s-title" mono autoFocus={!s} readOnly={!!s} value={d.title} onChange={(e) => set({ title: e.target.value })} invalid={!!titleErr} placeholder="archive-eu" /></Field>
          {!crate && <Field label="Region" htmlFor="s-region"><Input id="s-region" mono value={d.region} onChange={(e) => set({ region: e.target.value })} placeholder="eu-central-1" /></Field>}
          <Field label="Endpoint" htmlFor="s-ep" error={urlErr} hint={crate ? undefined : "Empty uses Amazon S3."} className="sm:col-span-2"><Input id="s-ep" mono value={d.endpoint} onChange={(e) => set({ endpoint: e.target.value })} invalid={!!urlErr} placeholder="https://" /></Field>
          {!crate && <Field label="Bucket" htmlFor="s-b"><Input id="s-b" mono value={d.bucket} onChange={(e) => set({ bucket: e.target.value })} /></Field>}
          {!crate && <span />}
          {!crate && secretSelect("s-k", "Access key id from", d.key_id_ref, (v) => set({ key_id_ref: v }), "Both keys, or neither.")}
          {secretSelect("s-sec", crate ? "API key from" : "Secret from", d.secret_ref, (v) => set({ secret_ref: v }))}
        </div>
        <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">Secrets never pass through the console. {secretKeys.length ? "Pick one that exists, or create another on the server: " : "None exists yet. Create one on the server: "}<Mono>arc settings set filer_{crate ? "crate" : "s3"}_{d.title || "name"}_key &lt;value&gt; --secret</Mono></p>
        <label className="flex items-center justify-between gap-3 text-[13px]"><span><span className="font-medium">Always redirect downloads</span><span className="block text-[12.5px] text-text-faint">Clients fetch straight from the storage with a signed URL.</span></span><Switch checked={d.redirect_always} onChange={(v) => set({ redirect_always: v })} label="Always redirect" /></label>
        {!d.redirect_always && <Field label="Redirect files larger than" htmlFor="s-mb" hint="0 means never: the app streams every download."><Input id="s-mb" inputMode="numeric" value={String(d.redirect_over_mb)} onChange={(e) => set({ redirect_over_mb: Number(e.target.value.replace(/\D/g, "")) || 0 })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">MB</span>} /></Field>}
        {serverError && <p role="alert" className="rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger">{serverError}</p>}
      </form>
    </Dialog>
  );
}
