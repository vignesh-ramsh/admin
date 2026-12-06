import { useMemo, useRef, useState } from "react";
import { AlertTriangle, Box, Check, CircleAlert, Cloud, Copy, Download, FileImage, FileSpreadsheet, FileText, FolderOpen, Globe, HardDrive, LayoutGrid, List, Loader2, Lock, Pencil, Plug, Plus, RefreshCw, ShieldCheck, ShieldX, Star, Trash2, Upload, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { formatBytes, formatDateTime, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { copyText, useLocalState } from "../../lib/hooks";
import { CURRENT_USER } from "../../data/db";
import { fileUsage, filerSettingsStore, filesStore, saveFilerSettings, SECRET_KEYS, storagesStore, uid, type FileRec, type FileStatus, type FilerSettings, type StorageRec } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge, type Tone } from "../../ui/Badge";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, SearchInput, Select, Switch } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented, Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { ChipsInput } from "../access/common";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Meter, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";

type Tab = "files" | "storage" | "settings";
const STATUS: Record<FileStatus, { tone: Tone; label: string }> = { clean: { tone: "success", label: "Clean" }, pending: { tone: "warning", label: "Scanning" }, infected: { tone: "danger", label: "Infected" }, skipped: { tone: "neutral", label: "Not scanned" }, deleted: { tone: "neutral", label: "Deleted" } };
type Kind = "all" | "image" | "doc" | "sheet";
const kindOf = (f: FileRec): Exclude<Kind, "all"> => (f.content_type.startsWith("image/") ? "image" : /sheet|excel|csv/.test(f.content_type) ? "sheet" : "doc");
const ICON = { image: FileImage, doc: FileText, sheet: FileSpreadsheet };
const TINT = { image: "bg-info-bg text-info", doc: "bg-danger-bg text-danger", sheet: "bg-success-bg text-success" };

export function FilesPage() {
  usePageCrumb(null, []);
  const [tab, setTab] = useLocalState<Tab>("proto-files-tab", "files");
  const [upload, setUpload] = useState(false);
  return (
    <PageFrame
      title="File Manager"
      description="Everything uploaded through File fields, where it's stored, and how uploads are scanned."
      actions={tab === "files" && <Button variant="primary" icon={<Upload size={15} />} onClick={() => setUpload(true)}>Upload</Button>}
      tabs={<div className="-mt-2 border-b border-border"><Tabs value={tab} onChange={setTab} items={[{ value: "files", label: "Files", count: filesStore.get().length }, { value: "storage", label: "Storage", count: storagesStore.get().list.length }, { value: "settings", label: "Settings" }]} /></div>}
    >
      {tab === "files" && <FilesTab />}
      {tab === "storage" && <StorageTab />}
      {tab === "settings" && <SettingsTab />}
      {upload && <UploadDialog onClose={() => setUpload(false)} />}
    </PageFrame>
  );
}

/* ================= files ================= */

function Thumb({ f, big }: { f: FileRec; big?: boolean }) {
  const k = kindOf(f);
  const I = ICON[k];
  if (f.dataUrl) return <img src={f.dataUrl} alt="" className="h-full w-full object-cover" />;
  if (k === "image" && f.original_filename.startsWith("avatar-")) {
    const n = Number(f.original_filename.replace(/\D/g, "")) || 1;
    return <span className={cn("flex h-full w-full items-center justify-center", ["bg-info-bg", "bg-success-bg", "bg-warning-bg", "bg-selected"][n % 4])}><span className={cn("flex items-center justify-center rounded-full bg-surface/70 font-semibold text-text-muted", big ? "h-24 w-24 text-[28px]" : "h-12 w-12 text-[15px]")}>{String.fromCharCode(65 + (n * 7) % 26)}{String.fromCharCode(65 + (n * 11) % 26)}</span></span>;
  }
  const ext = f.original_filename.split(".").pop()?.toUpperCase() ?? "";
  return (
    <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-sunken">
      <span className={cn("flex items-center justify-center rounded-xl", TINT[k], big ? "h-20 w-20" : "h-11 w-11")}><I size={big ? 36 : 20} strokeWidth={1.6} /></span>
      <span className="font-mono text-[11px] font-medium tracking-wide text-text-faint">{ext}</span>
    </span>
  );
}

function FilesTab() {
  const toast = useToast();
  const files = filesStore.use();
  const [view, setView] = useLocalState<"grid" | "list">("proto-files-view", "grid");
  const [kind, setKind] = useState<Kind>("all");
  const [access, setAccess] = useState("");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return files.filter((f) => (kind === "all" || kindOf(f) === kind) && (!access || (access === "private") === f.private) && (!status || f.status === status) && (!t || `${f.original_filename} ${f.path} ${f.created_by}`.toLowerCase().includes(t)));
  }, [files, kind, access, status, q]);
  const n = (k: Kind) => files.filter((f) => kindOf(f) === k).length;
  const infected = files.filter((f) => f.status === "infected");
  const total = rows.reduce((s, f) => s + f.size_bytes, 0);

  const cols: Col<FileRec>[] = [
    { key: "name", header: "Name", cell: (f) => { const k = kindOf(f); const I = ICON[k]; return <span className="flex min-w-0 items-center gap-2.5"><span className={cn("flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg", TINT[k])}>{f.dataUrl ? <img src={f.dataUrl} alt="" className="h-full w-full object-cover" /> : <I size={15} />}</span><span className="min-w-0"><span className="block truncate font-medium">{f.original_filename}</span><span className="block truncate text-[12px] text-text-faint">{f.path}</span></span></span>; }, sort: (a, b) => a.original_filename.localeCompare(b.original_filename) },
    { key: "size", header: "Size", align: "right", cell: (f) => <span className="tnum text-text-muted">{formatBytes(f.size_bytes)}</span>, sort: (a, b) => a.size_bytes - b.size_bytes },
    { key: "access", header: "Access", cell: (f) => f.private ? <span className="flex items-center gap-1 text-text-muted"><Lock size={12} /> Private</span> : <span className="flex items-center gap-1 text-text-muted"><Globe size={12} /> Public</span>, hide: "md" },
    { key: "storage", header: "Storage", cell: (f) => <Mono>{f.storage}</Mono>, hide: "lg" },
    { key: "scan", header: "Scan", cell: (f) => <Status tone={STATUS[f.status].tone} pulse={f.status === "pending"}>{STATUS[f.status].label}</Status> },
    { key: "at", header: "Uploaded", cell: (f) => <span className="text-text-muted">{rel(f.created_at)}</span>, sort: (a, b) => a.created_at.localeCompare(b.created_at), hide: "md" },
  ];
  const openFile = files.find((f) => f.id === open);

  return (
    <>
      {infected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-[13px] text-danger">
          <ShieldX size={16} className="shrink-0" />
          <span className="flex-1"><strong>{plural(infected.length, "file")} failed the antivirus scan</strong> and {infected.length === 1 ? "isn't" : "aren't"} served to anyone. Delete {infected.length === 1 ? "it" : "them"}, or re-scan if you think it's a false positive.</span>
          <Button size="xs" variant="secondary" onClick={() => setStatus("infected")}>Show {infected.length === 1 ? "it" : "them"}</Button>
        </div>
      )}
      <Toolbar right={<span className="flex items-center gap-3"><span className="tnum">{plural(rows.length, "file")} · {formatBytes(total)}</span><Segmented label="View" value={view} onChange={setView} items={[{ value: "grid", label: <LayoutGrid size={14} />, title: "Grid" }, { value: "list", label: <List size={14} />, title: "List" }]} /></span>}>
        <SearchInput value={q} onChange={setQ} placeholder="File name, folder, uploader…" className="w-full sm:w-64" />
        <FilterPills label="Type" value={kind} onChange={setKind} items={[{ value: "all", label: "All", count: files.length }, { value: "image", label: "Images", count: n("image") }, { value: "doc", label: "Documents", count: n("doc") }, { value: "sheet", label: "Spreadsheets", count: n("sheet") }]} />
        <Select value={access} onChange={(e) => setAccess(e.target.value)} aria-label="Access" className="!w-auto"><option value="">Any access</option><option value="public">Public</option><option value="private">Private</option></Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Scan status" className="!w-auto"><option value="">Any scan result</option><option value="clean">Clean</option><option value="pending">Scanning</option><option value="infected">Infected</option></Select>
      </Toolbar>
      {view === "grid" ? (
        rows.length === 0 ? <EmptyState icon={<FolderOpen size={20} />} title="No files match">Clear a filter, or upload something.</EmptyState> : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {rows.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setOpen(f.id)} className={cn("group flex w-full flex-col overflow-hidden rounded-xl border bg-surface text-left shadow-card transition-colors hover:border-border-strong", open === f.id ? "border-accent-500" : f.status === "infected" ? "border-danger/50" : "border-border")}>
                  <span className="relative block aspect-[16/11] overflow-hidden border-b border-border">
                    <Thumb f={f} />
                    <span className="absolute left-2 top-2 flex gap-1">
                      {f.private && <span className="flex h-6 items-center gap-1 rounded-md bg-surface/90 px-1.5 text-[11.5px] font-medium text-text-muted shadow-card"><Lock size={11} /> Private</span>}
                    </span>
                    {f.status !== "clean" && <span className="absolute right-2 top-2 rounded-md bg-surface/90 px-1.5 py-0.5 shadow-card"><Status tone={STATUS[f.status].tone} pulse={f.status === "pending"}>{STATUS[f.status].label}</Status></span>}
                  </span>
                  <span className="flex flex-col gap-0.5 px-3 py-2.5">
                    <span className="truncate text-[13px] font-medium">{f.original_filename}</span>
                    <span className="truncate text-[12px] text-text-faint">{formatBytes(f.size_bytes)} · {rel(f.created_at)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <DataTable label="Files" rows={rows} cols={cols} rowKey={(f) => f.id} onOpen={(f) => setOpen(f.id)} active={open} defaultSort={{ key: "at", desc: true }}
          empty={<EmptyState icon={<FolderOpen size={20} />} title="No files match">Clear a filter, or upload something.</EmptyState>}
          card={(f) => <span className="flex items-center gap-3"><span className="h-12 w-12 shrink-0 overflow-hidden rounded-lg"><Thumb f={f} /></span><span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.original_filename}</span><span className="text-[12.5px] text-text-faint">{formatBytes(f.size_bytes)} · {rel(f.created_at)}</span></span><Status tone={STATUS[f.status].tone}>{STATUS[f.status].label}</Status></span>} />
      )}
      {openFile && (
        <Sheet label={openFile.original_filename} onClose={() => setOpen(null)} width={540}>
          <FileSheet key={openFile.id} f={openFile} onClose={() => setOpen(null)} onDeleted={() => { setOpen(null); toast.success("File deleted", `Purged from storage in ${filerSettingsStore.get().purge_after_days} days.`); }} />
        </Sheet>
      )}
    </>
  );
}

function FileSheet({ f, onClose, onDeleted }: { f: FileRec; onClose: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const { openTable } = useWorkspace();
  const [confirm, setConfirm] = useState(false);
  const used = fileUsage(f);
  const servable = f.status === "clean" || f.status === "skipped";
  const rescan = () => {
    filesStore.set((fs) => fs.map((x) => (x.id === f.id ? { ...x, status: "pending" } : x)));
    window.setTimeout(() => filesStore.set((fs) => fs.map((x) => (x.id === f.id ? { ...x, status: f.status === "infected" ? "infected" : "clean" } : x))), 1600);
    toast.info("Re-scan queued", "filer.rescan_pending picks it up within a minute.");
  };
  return (
    <SheetFrame title={f.original_filename} subtitle={<span className="flex flex-wrap items-center gap-2">{formatBytes(f.size_bytes)} · {f.content_type}<Status tone={STATUS[f.status].tone} pulse={f.status === "pending"}>{STATUS[f.status].label}</Status></span>} onClose={onClose}
      footer={<>
        <Button variant="danger-ghost" icon={<Trash2 size={14} />} onClick={() => setConfirm(true)}>Delete</Button>
        <span className="flex-1" />
        <Button icon={<Copy size={14} />} disabled={!servable} onClick={() => copyText(`https://admin.acme.example/files/${f.file_id}${f.private ? "?sig=…&exp=900" : ""}`).then(() => toast.success(f.private ? "Signed link copied" : "Link copied", f.private ? "Valid for 15 minutes." : "Anyone with it can open the file."))}>Copy link</Button>
        <Button variant="primary" icon={<Download size={14} />} disabled={!servable} onClick={() => toast.info("Download starts here", "The prototype doesn't serve files.")}>Download</Button>
      </>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <div className="aspect-[16/10] overflow-hidden rounded-xl border border-border"><Thumb f={f} big /></div>
        {f.status === "infected" && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger"><ShieldX size={14} className="mt-0.5 shrink-0" /> ClamAV flagged it (Win.Test.EICAR_HDB-1). It's never served — not even to admins.</p>}
        {(f.status === "infected" || f.status === "pending") && <Button size="sm" className="self-start" icon={<RefreshCw size={13} />} onClick={rescan}>Scan again</Button>}
        <Section title={`Used in · ${used.length}`} description={used.length ? undefined : "No row points at this file. Deleting it breaks nothing."}>
          {used.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {used.map((u) => <li key={u.rowId}><button type="button" onClick={() => openTable(u.table, u.rowId)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-hover"><span className="font-medium">{u.label}</span><span className="font-mono text-[12px] text-text-faint">{u.table}.{u.field}</span></button></li>)}
            </ul>
          )}
        </Section>
        <KV items={[
          ["Access", f.private ? <span className="flex items-center gap-1"><Lock size={12} /> Private — signed links only</span> : <span className="flex items-center gap-1"><Globe size={12} /> Public</span>],
          ["Folder", f.path],
          ["Storage", <Mono>{f.storage}</Mono>],
          ["Key", <Mono>{f.storage_key}</Mono>],
          ["File id", <Mono>{f.file_id}</Mono>],
          ["Checksum", <Mono>{f.checksum}</Mono>],
          ["Uploaded", `${rel(f.created_at)} by ${f.created_by} · ${formatDateTime(f.created_at)}`],
        ]} />
      </div>
      {confirm && (
        <Confirm title={`Delete ${f.original_filename}?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Delete" danger onConfirm={() => { filesStore.set((fs) => fs.filter((x) => x.id !== f.id)); onDeleted(); }} onClose={() => setConfirm(false)}>
          {used.length ? <p className="flex items-start gap-2 text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {plural(used.length, "row")} still point at it and will show a missing file.</p> : null}
          <p>It's soft-deleted now and removed from <Mono>{f.storage}</Mono> after {filerSettingsStore.get().purge_after_days} days.</p>
        </Confirm>
      )}
    </SheetFrame>
  );
}

type Pick = { file: File; error: string | null; progress: number; dataUrl?: string };
function UploadDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const settings = filerSettingsStore.use();
  const storages = storagesStore.use();
  const [picks, setPicks] = useState<Pick[]>([]);
  const [priv, setPriv] = useState(true);
  const [storage, setStorage] = useState(storages.default);
  const [path, setPath] = useState("/shared");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const allowed = (type: string) => settings.allowed_content_types.some((p) => (p.endsWith("/*") ? type.startsWith(p.slice(0, -1)) : p === type));
  const add = (list: FileList | null) => {
    if (!list) return;
    const next: Pick[] = Array.from(list).map((file) => ({ file, progress: 0, error: file.size > settings.max_upload_mb * 1024 * 1024 ? `Larger than the ${settings.max_upload_mb} MB limit` : !allowed(file.type || "application/octet-stream") ? `${file.type || "This type"} isn't allowed` : null }));
    next.forEach((p, i) => {
      if (p.file.type.startsWith("image/") && p.file.size < 4e6) {
        const r = new FileReader();
        r.onload = () => setPicks((ps) => ps.map((x) => (x.file === next[i].file ? { ...x, dataUrl: String(r.result) } : x)));
        r.readAsDataURL(p.file);
      }
    });
    setPicks((ps) => [...ps, ...next]);
  };
  const good = picks.filter((p) => !p.error);
  const start = () => {
    setBusy(true);
    let k = 0;
    const id = window.setInterval(() => {
      k += 1;
      setPicks((ps) => ps.map((p) => (p.error ? p : { ...p, progress: Math.min(1, k / 8) })));
      if (k >= 8) {
        window.clearInterval(id);
        const recs: FileRec[] = good.map((p) => ({ id: uid("file"), file_id: uid("f").slice(-12), storage, storage_key: `${path.replace(/^\//, "") || "root"}/${uid("k").slice(-12)}`, original_filename: p.file.name, content_type: p.file.type || "application/octet-stream", size_bytes: p.file.size, checksum: "sha256:…", private: priv, path, status: (priv ? settings.scan_private : settings.scan_public) ? "pending" : "skipped", created_at: NOW.toISOString(), created_by: CURRENT_USER.name, dataUrl: picks.find((x) => x.file === p.file)?.dataUrl }));
        filesStore.set((fs) => [...recs, ...fs]);
        window.setTimeout(() => filesStore.set((fs) => fs.map((x) => (recs.some((r) => r.id === x.id) && x.status === "pending" ? { ...x, status: "clean" } : x))), 2200);
        toast.success(`${plural(recs.length, "file")} uploaded`, recs.some((r) => r.status === "pending") ? "Scanning now — they're served once clean." : undefined);
        onClose();
      }
    }, 120);
  };
  return (
    <Dialog title="Upload files" icon={<Upload size={16} />} onClose={onClose} size="md"
      footer={<><span className="mr-auto text-[12.5px] text-text-faint">Max {settings.max_upload_mb} MB each</span><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!good.length || busy} onClick={start} icon={busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}>Upload {good.length ? plural(good.length, "file") : ""}</Button></>}>
      <div className="flex flex-col gap-4">
        <button type="button" onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors", over ? "border-accent-500 bg-selected" : "border-border-strong hover:bg-hover")}>
          <Upload size={22} className="text-text-faint" />
          <span className="text-[13.5px] font-medium">Drop files here, or click to choose</span>
          <span className="text-[12px] text-text-faint">Images, PDF, CSV and Excel</span>
          <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </button>
        {picks.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {picks.map((p, i) => (
              <li key={i} className={cn("flex items-center gap-3 rounded-lg border px-3 py-2", p.error ? "border-danger/40 bg-danger-bg/50" : "border-border")}>
                <span className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-sunken">{p.dataUrl ? <img src={p.dataUrl} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-text-faint"><FileText size={16} /></span>}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{p.file.name}</span>
                  {p.error ? <span className="text-[12px] text-danger">{p.error}</span> : busy ? <Meter value={p.progress} className="mt-1" /> : <span className="text-[12px] text-text-faint">{formatBytes(p.file.size)} · {p.file.type || "unknown type"}</span>}
                </span>
                {!busy && <IconButton size="xs" label="Remove" icon={<X size={13} />} onClick={() => setPicks((ps) => ps.filter((_, k) => k !== i))} />}
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Folder" htmlFor="up-path"><Input id="up-path" mono value={path} onChange={(e) => setPath(e.target.value)} /></Field>
          <Field label="Storage" htmlFor="up-st"><Select id="up-st" value={storage} onChange={(e) => setStorage(e.target.value)}>{storages.list.filter((s) => s.uploads_enabled).map((s) => <option key={s.title}>{s.title}</option>)}</Select></Field>
        </div>
        <label className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 text-[13px]">
          <span><span className="font-medium">Private</span><span className="block text-[12.5px] text-text-faint">{!settings.allow_public_uploads ? "Served through signed links that expire. Public uploads are turned off in File Manager settings." : priv ? "Served only through signed links that expire." : "Anyone with the link can open it."}</span></span>
          <Switch checked={priv} disabled={!settings.allow_public_uploads && priv} onChange={setPriv} label="Private" />
        </label>
      </div>
    </Dialog>
  );
}

/* ================= storage ================= */

const KIND_ICON = { local: HardDrive, s3: Cloud, crate: Box };
function StorageTab() {
  const toast = useToast();
  const st = storagesStore.use();
  const files = filesStore.use();
  const [testing, setTesting] = useState<Record<string, "busy" | { ok: boolean; ms: number; detail: string }>>({});
  const [edit, setEdit] = useState<StorageRec | "new" | null>(null);
  const [del, setDel] = useState<StorageRec | null>(null);
  const usage = (t: string) => { const fs = files.filter((f) => f.storage === t); return { n: fs.length, bytes: fs.reduce((s, f) => s + f.size_bytes, 0) }; };
  const totalBytes = files.reduce((s, f) => s + f.size_bytes, 0) || 1;
  const test = (s: StorageRec) => {
    setTesting((t) => ({ ...t, [s.title]: "busy" }));
    window.setTimeout(() => setTesting((t) => ({ ...t, [s.title]: s.kind === "crate" ? { ok: false, ms: 5003, detail: "Timed out reaching crate.eu-central.example.net:443 — check the endpoint and firewall." } : { ok: true, ms: s.kind === "local" ? 1 : 64, detail: s.kind === "local" ? "Writable, 412 GB free." : "Listed, wrote and deleted a probe object." } })), 900);
  };
  const patch = (title: string, p: Partial<StorageRec>) => storagesStore.set((x) => ({ ...x, list: x.list.map((s) => (s.title === title ? { ...s, ...p } : s)) }));
  return (
    <>
      <Toolbar right={<Button icon={<Plus size={14} />} onClick={() => setEdit("new")}>Add storage</Button>}>
        <p className="text-[13px] text-text-muted">New uploads go to the default. Existing files stay where they were written.</p>
      </Toolbar>
      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {st.list.map((s) => {
          const I = KIND_ICON[s.kind];
          const u = usage(s.title);
          const t = testing[s.title];
          const isDefault = st.default === s.title;
          return (
            <article key={s.title} className={cn("flex flex-col gap-4 rounded-xl border bg-surface p-4 shadow-card", isDefault ? "border-accent-500/60" : "border-border")}>
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-muted"><I size={18} /></span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5"><span className="font-mono text-[14px] font-semibold">{s.title}</span><Badge>{s.kind === "local" ? "Local disk" : s.kind === "s3" ? "S3" : "Crate"}</Badge>{isDefault && <Badge tone="accent"><Star size={10} /> default</Badge>}</p>
                  <p className="mt-0.5 truncate font-mono text-[12px] text-text-faint">{s.endpoint}{s.bucket ? ` / ${s.bucket}` : ""}</p>
                </div>
                {!s.built_in && <IconButton size="xs" label="Edit" icon={<Pencil size={14} />} onClick={() => setEdit(s)} />}
              </div>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-[12.5px]"><span className="text-text-muted">{plural(u.n, "file")}</span><span className="tnum text-text-faint">{formatBytes(u.bytes)}</span></div>
                <Meter value={u.bytes / totalBytes} tone={isDefault ? "accent" : "neutral"} />
              </div>
              <KV className="text-[12.5px]" items={[...(s.region ? [["Region", s.region] as [string, string]] : []), ...(s.key_id_ref ? [["Credentials", <span className="font-mono text-[12px]">{s.key_id_ref} · {s.secret_ref}</span>] as [string, React.ReactNode]] : []), ["Downloads", s.redirect_always ? "Redirect to the storage" : s.redirect_over_mb ? `Redirect files over ${s.redirect_over_mb} MB` : "Streamed through the app"]]} />
              {t && t !== "busy" && <p className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px]", t.ok ? "bg-success-bg text-success" : "bg-danger-bg text-danger")}>{t.ok ? <Check size={14} className="mt-0.5 shrink-0" /> : <CircleAlert size={14} className="mt-0.5 shrink-0" />}<span>{t.detail} <span className="opacity-70">({t.ms} ms)</span></span></p>}
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border pt-3">
                <label className="mr-auto flex items-center gap-2 text-[13px] text-text-muted"><Switch size="sm" checked={s.uploads_enabled} disabled={isDefault} onChange={(v) => { patch(s.title, { uploads_enabled: v }); toast.success(v ? "Uploads on" : "Uploads off", s.title); }} label="Accept uploads" />Uploads</label>
                <Button size="xs" variant="ghost" icon={t === "busy" ? <Loader2 size={13} className="animate-spin" /> : <Plug size={13} />} disabled={t === "busy"} onClick={() => test(s)}>Test</Button>
                {!isDefault && <Button size="xs" variant="ghost" icon={<Star size={13} />} disabled={!s.uploads_enabled} onClick={() => { storagesStore.set((x) => ({ ...x, default: s.title })); toast.success(`${s.title} is the default`, "New uploads go there."); }}>Make default</Button>}
                {!s.built_in && !isDefault && <IconButton size="xs" label="Delete" icon={<Trash2 size={13} />} onClick={() => setDel(s)} />}
              </div>
            </article>
          );
        })}
      </div>
      {edit && <StorageDialog s={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {del && (usage(del.title).n > 0 ? (
        <Confirm title={`${del.title} still holds files`} icon={<AlertTriangle size={16} />} confirm="OK" onConfirm={() => setDel(null)} onClose={() => setDel(null)}>
          <p>{plural(usage(del.title).n, "file")} live there. Move or delete them first — a storage with files can't be removed.</p>
        </Confirm>
      ) : (
        <Confirm title={`Delete ${del.title}?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Delete" danger onConfirm={() => { storagesStore.set((x) => ({ ...x, list: x.list.filter((s) => s.title !== del.title) })); setDel(null); toast.success("Storage removed"); }} onClose={() => setDel(null)}>
          <p>It holds no files. The bucket itself and its secrets are left alone.</p>
        </Confirm>
      ))}
    </>
  );
}

function StorageDialog({ s, onClose }: { s: StorageRec | null; onClose: () => void }) {
  const toast = useToast();
  const st = storagesStore.use();
  const [d, setD] = useState<StorageRec>(s ?? { title: "", kind: "s3", endpoint: "https://", bucket: "", region: "", key_id_ref: SECRET_KEYS[0], secret_ref: SECRET_KEYS[1], redirect_always: false, redirect_over_mb: 20, uploads_enabled: true, built_in: false });
  const set = (p: Partial<StorageRec>) => setD((x) => ({ ...x, ...p }));
  const titleErr = !d.title ? null : !/^[a-z][a-z0-9-]{1,30}$/.test(d.title) ? "Lowercase letters, digits and dashes." : !s && st.list.some((x) => x.title === d.title) ? "Already used." : null;
  const urlErr = d.endpoint && !/^https:\/\/[^\s/]+/.test(d.endpoint) ? "Must be an https:// URL." : null;
  const ok = d.title && !titleErr && !urlErr && d.bucket;
  const save = () => {
    if (!ok) return;
    storagesStore.set((x) => ({ ...x, list: s ? x.list.map((y) => (y.title === s.title ? d : y)) : [...x.list, d] }));
    toast.success(s ? "Storage saved" : `${d.title} added`, "Test it before making it the default.");
    onClose();
  };
  return (
    <Dialog title={s ? `Edit ${s.title}` : "Add storage"} icon={<Cloud size={16} />} onClose={onClose} size="md" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={save}>{s ? "Save" : "Add storage"}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Segmented label="Kind" value={d.kind === "local" ? "s3" : d.kind} onChange={(k) => set({ kind: k })} items={[{ value: "s3", label: "S3-compatible" }, { value: "crate", label: "Crate vault" }]} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="s-title" error={titleErr} hint="Files record it; it can't change later."><Input id="s-title" mono autoFocus={!s} readOnly={!!s} value={d.title} onChange={(e) => set({ title: e.target.value })} invalid={!!titleErr} placeholder="archive-eu" /></Field>
          <Field label="Region" htmlFor="s-region"><Input id="s-region" mono value={d.region} onChange={(e) => set({ region: e.target.value })} placeholder="eu-central-1" /></Field>
          <Field label="Endpoint" htmlFor="s-ep" error={urlErr} className="sm:col-span-2"><Input id="s-ep" mono value={d.endpoint} onChange={(e) => set({ endpoint: e.target.value })} invalid={!!urlErr} /></Field>
          <Field label="Bucket" htmlFor="s-b"><Input id="s-b" mono value={d.bucket} onChange={(e) => set({ bucket: e.target.value })} /></Field>
          <span />
          <Field label="Access key id from" htmlFor="s-k"><Select id="s-k" value={d.key_id_ref} onChange={(e) => set({ key_id_ref: e.target.value })}>{SECRET_KEYS.map((k) => <option key={k}>{k}</option>)}</Select></Field>
          <Field label="Secret from" htmlFor="s-sec"><Select id="s-sec" value={d.secret_ref} onChange={(e) => set({ secret_ref: e.target.value })}>{SECRET_KEYS.map((k) => <option key={k}>{k}</option>)}</Select></Field>
        </div>
        <p className="rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted">Secrets never pass through the console. Set them on the server: <Mono>arc settings set {d.secret_ref} &lt;value&gt; --secret</Mono></p>
        <label className="flex items-center justify-between gap-3 text-[13px]"><span><span className="font-medium">Always redirect downloads</span><span className="block text-[12.5px] text-text-faint">Clients fetch straight from the storage with a signed URL.</span></span><Switch checked={d.redirect_always} onChange={(v) => set({ redirect_always: v })} label="Always redirect" /></label>
        {!d.redirect_always && <Field label="Redirect files larger than" htmlFor="s-mb"><Input id="s-mb" inputMode="numeric" value={String(d.redirect_over_mb)} onChange={(e) => set({ redirect_over_mb: Number(e.target.value.replace(/\D/g, "")) || 0 })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">MB</span>} /></Field>}
      </form>
    </Dialog>
  );
}

/* ================= settings ================= */

function SettingsTab() {
  const toast = useToast();
  const saved = filerSettingsStore.use();
  const [d, setD] = useState<FilerSettings>(saved);
  const [checking, setChecking] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(saved);
  const set = (p: Partial<FilerSettings>) => setD((x) => ({ ...x, ...p }));
  const save = () => {
    const before = saved;
    saveFilerSettings(d);
    toast.success("File settings saved", undefined, { label: "Undo", run: () => { saveFilerSettings(before); setD(before); } });
  };
  const row = (title: string, hint: string, control: React.ReactNode) => (
    <div className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex-1"><p className="text-[13.5px] font-medium">{title}</p><p className="text-[12.5px] text-text-faint">{hint}</p></div>
      <div className="sm:w-[300px] sm:shrink-0">{control}</div>
    </div>
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Section title="Antivirus">
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface p-4 shadow-card">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-success-bg text-success"><ShieldCheck size={19} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] font-medium">ClamAV is connected</p>
            <p className="text-[12.5px] text-text-faint">ClamAV 1.4.1 · signatures 27471 · <span className="font-mono">{d.clamav_socket}</span></p>
          </div>
          <Button size="sm" icon={checking ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} onClick={() => { setChecking(true); window.setTimeout(() => { setChecking(false); toast.success("ClamAV answered", "3 ms round trip."); }, 700); }}>Check again</Button>
        </div>
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Scan public uploads", "Files anyone with a link can open.", <Switch checked={d.scan_public} onChange={(v) => set({ scan_public: v })} label="Scan public uploads" />)}
          {row("Scan private uploads", "Served only through signed links.", <Switch checked={d.scan_private} onChange={(v) => set({ scan_private: v })} label="Scan private uploads" />)}
          {row("ClamAV socket", "Unix socket or host:port of clamd.", <Input mono value={d.clamav_socket} onChange={(e) => set({ clamav_socket: e.target.value })} />)}
        </div>
        {(!d.scan_public || !d.scan_private) && <p className="flex items-start gap-2 text-[12.5px] text-warning"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> Unscanned files are served as soon as they're uploaded.</p>}
      </Section>
      <Section title="Uploads">
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Largest upload", "Per file. The web server's own body limit must allow it too.", <Input inputMode="numeric" value={String(d.max_upload_mb)} onChange={(e) => set({ max_upload_mb: Number(e.target.value.replace(/\D/g, "")) || 0 })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">MB</span>} />)}
          {row("Allowed types", "MIME types; type/* allows a family.", <ChipsInput value={d.allowed_content_types} onChange={(v) => set({ allowed_content_types: v })} placeholder="image/*" validate={(v) => /^[a-z]+\/([a-z0-9.+-]+|\*)$/i.test(v) || "Use type/subtype, e.g. application/pdf"} />)}
          {row("Check the real type", "Compare the bytes to the claimed type, so a renamed .exe can't pass as a PDF.", <Switch checked={d.verify_content_type} onChange={(v) => set({ verify_content_type: v })} label="Verify content type" />)}
          {row("Allow public uploads", "Off means every new file is private.", <Switch checked={d.allow_public_uploads} onChange={(v) => set({ allow_public_uploads: v })} label="Allow public uploads" />)}
        </div>
      </Section>
      <Section title="Retention">
        <div className="divide-y divide-border rounded-xl border border-border bg-surface">
          {row("Purge deleted files after", "filer.purge_deleted removes them from storage nightly.", <Input inputMode="numeric" value={String(d.purge_after_days)} onChange={(e) => set({ purge_after_days: Number(e.target.value.replace(/\D/g, "")) || 0 })} trailing={<span className="pr-2 text-[12.5px] text-text-faint">days</span>} />)}
        </div>
      </Section>
      {dirty && (
        <div className="sticky bottom-4 z-20 flex animate-slide-up items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-float">
          <span className="flex-1 text-[13px] font-medium">Unsaved changes</span>
          <Button variant="ghost" onClick={() => setD(saved)}>Discard</Button>
          <Button variant="primary" onClick={save}>Save</Button>
        </div>
      )}
      <p className="text-[12.5px] text-text-faint">These are the <span className="font-mono">filer_*</span> settings in friendly units. The Settings page lists the same keys raw; a change in one place shows in the other.</p>
    </div>
  );
}
