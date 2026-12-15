import { useMemo, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CircleAlert, Copy, Download, Eye, FolderOpen, Globe, LayoutGrid, List, Loader2, Lock, ShieldX, Trash2, Upload, X, Check } from "lucide-react";
import { filer } from "@/api/endpoints";
import { actionError, loadError } from "@/api/errors";
import { keys } from "@/api/query";
import type { FilerFileRow } from "@/api/types";
import { uploadFile } from "@/api/upload";
import { cn } from "../../lib/cn";
import { formatBytes, formatDateTime, plural } from "../../lib/format";
import { copyText, useDebounced, useLocalState } from "../../lib/hooks";
import { KIND_ICON, KIND_TINT, SCAN, absoluteUrl, extOf, kindOf, servable, useFileCounts, useFilerSettings, useInvalidateFiles, useStorages, type Kind } from "../../data/files";
import { useWorkspace } from "../../data/workspace";
import { usePageCrumb } from "../../shell/crumbs";
import { Button, IconButton } from "../../ui/Button";
import { Field, Input, SearchInput, Select, Switch } from "../../ui/Inputs";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Segmented, Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { Confirm, DataTable, EmptyState, FilterPills, KV, Mono, PageFrame, Section, SheetFrame, Status, Toolbar, rel, type Col } from "../kit";
import { StorageTab } from "./FilerStorage";
import { SettingsTab } from "./FilerSettings";

type Tab = "files" | "storage" | "settings";
type KindFilter = "all" | Kind;

export function FilesPage() {
  usePageCrumb(null, []);
  const [tab, setTab] = useLocalState<Tab>("admin-files-tab", "files");
  const [upload, setUpload] = useState(false);
  const counts = useFileCounts().data;
  const storages = useStorages().data;
  return (
    <PageFrame
      title="File Manager"
      description="Everything uploaded through File fields, where it's stored, and how uploads are scanned."
      actions={tab === "files" && <Button variant="primary" icon={<Upload size={15} />} onClick={() => setUpload(true)}>Upload</Button>}
      tabs={<div className="-mt-2 border-b border-border"><Tabs value={tab} onChange={setTab} items={[{ value: "files", label: "Files", count: counts?.files }, { value: "storage", label: "Storage", count: storages ? storages.storages.length : undefined }, { value: "settings", label: "Settings" }]} /></div>}
    >
      {tab === "files" && <FilesTab />}
      {tab === "storage" && <StorageTab />}
      {tab === "settings" && <SettingsTab />}
      {upload && <UploadDialog onClose={() => setUpload(false)} />}
    </PageFrame>
  );
}

/* ================= files ================= */

/** What a file looks like in every list: its kind's icon and extension, never the file itself. */
function FileIcon({ name, contentType, size = "sm" }: { name: string; contentType: string; size?: "sm" | "lg" }) {
  const kind = kindOf(contentType);
  const Icon = KIND_ICON[kind];
  if (size === "lg") {
    return (
      <span className="flex h-full w-full flex-col items-center justify-center gap-2 bg-sunken">
        <span className={cn("flex h-14 w-14 items-center justify-center rounded-2xl", KIND_TINT[kind])}><Icon size={26} strokeWidth={1.6} /></span>
        <span className="font-mono text-[11px] font-medium tracking-wide text-text-faint">{extOf(name)}</span>
      </span>
    );
  }
  return <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", KIND_TINT[kind])}><Icon size={15} /></span>;
}

const PAGE = 50;

function FilesTab() {
  const [view, setView] = useLocalState<"grid" | "list">("admin-files-view", "grid");
  const [kind, setKind] = useState<KindFilter>("all");
  const [access, setAccess] = useState("");
  const [status, setStatus] = useState("");
  const [storage, setStorage] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const search = useDebounced(q, 300);
  const counts = useFileCounts().data;
  const storages = useStorages().data?.storages ?? [];

  const request = { q: search.trim(), kind: kind === "all" ? undefined : kind, status: status || undefined, storage: storage || undefined, private: access ? access === "private" : undefined };
  const list = useInfiniteQuery({
    queryKey: keys.filerFiles(request),
    queryFn: ({ pageParam }) => filer.files({ ...request, after: pageParam, limit: PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
    // a file that is still being scanned turns clean on its own
    refetchInterval: (q) => ((q.state.data?.pages ?? []).some((p) => p.rows.some((f) => f.status === "pending" || f.status === "uploading")) ? 5_000 : false),
  });
  const files = useMemo(() => (list.data?.pages ?? []).flatMap((p) => p.rows), [list.data]);
  const total = list.data?.pages[0]?.total ?? null;
  const infected = counts?.by_status.infected ?? 0;
  const filtered = request.q !== "" || kind !== "all" || !!access || !!status || !!storage;
  const openFile = files.find((f) => f.id === open);
  const clearAll = () => { setQ(""); setKind("all"); setAccess(""); setStatus(""); setStorage(""); };

  const cols: Col<FilerFileRow>[] = [
    { key: "name", header: "Name", cell: (f) => <span className="flex min-w-0 items-center gap-2.5"><FileIcon name={f.original_filename} contentType={f.content_type} /><span className="min-w-0"><span className="block truncate font-medium">{f.original_filename}</span><span className="block truncate text-[12px] text-text-faint">{f.path}</span></span></span> },
    { key: "size", header: "Size", align: "right", cell: (f) => <span className="tnum text-text-muted">{formatBytes(f.size_bytes)}</span> },
    { key: "access", header: "Access", cell: (f) => <span className="flex items-center gap-1 text-text-muted">{f.private ? <><Lock size={12} /> Private</> : <><Globe size={12} /> Public</>}</span>, hide: "md" },
    { key: "storage", header: "Storage", cell: (f) => <Mono>{f.storage}</Mono>, hide: "lg" },
    { key: "scan", header: "Scan", cell: (f) => <Status tone={SCAN[f.status].tone} pulse={f.status === "pending"}>{SCAN[f.status].label}</Status> },
    { key: "at", header: "Uploaded", cell: (f) => <span className="text-text-muted">{rel(f.created_at)}</span>, hide: "md" },
  ];
  const empty = filtered
    ? <EmptyState icon={<FolderOpen size={20} />} title="No files match" action={<Button onClick={clearAll}>Clear filters</Button>}>Try another word, or clear a filter.</EmptyState>
    : <EmptyState icon={<FolderOpen size={20} />} title="No files yet">Files uploaded here, or through a File field in a form, appear in this list.</EmptyState>;

  return (
    <>
      {infected > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/40 bg-danger-bg px-4 py-3 text-[13px] text-danger">
          <ShieldX size={16} className="shrink-0" />
          <span className="flex-1"><strong>{plural(infected, "file")} failed the antivirus scan</strong> and {infected === 1 ? "isn't" : "aren't"} served to anyone. Delete {infected === 1 ? "it" : "them"} unless you know it is a false alarm.</span>
          <Button size="xs" variant="secondary" onClick={() => setStatus("infected")}>Show {infected === 1 ? "it" : "them"}</Button>
        </div>
      )}
      <Toolbar right={<span className="flex items-center gap-3">{total !== null && <span className="tnum">{plural(total, "file")}</span>}<Segmented label="View" value={view} onChange={setView} items={[{ value: "grid", label: <LayoutGrid size={14} />, title: "Grid" }, { value: "list", label: <List size={14} />, title: "List" }]} /></span>} search={<SearchInput value={q} onChange={setQ} placeholder="File name, folder, uploader…" className="w-44 sm:w-64" />} pills={<FilterPills label="Type" value={kind} onChange={setKind} items={[{ value: "all", label: "All", count: counts?.files }, { value: "image", label: "Images", count: counts?.by_kind.image }, { value: "doc", label: "Documents", count: counts?.by_kind.doc }, { value: "sheet", label: "Spreadsheets", count: counts?.by_kind.sheet }]} />} filters={<><Select value={access} onChange={(e) => setAccess(e.target.value)} aria-label="Access" className="!w-auto"><option value="">Any access</option><option value="public">Public</option><option value="private">Private</option></Select><Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Scan status" className="!w-auto"><option value="">Any scan result</option><option value="clean">Clean</option><option value="pending">Scanning</option><option value="infected">Infected</option><option value="skipped">Not scanned</option><option value="deleted">Deleted</option></Select>{storages.length > 1 && <Select value={storage} onChange={(e) => setStorage(e.target.value)} aria-label="Storage" className="!w-auto"><option value="">Any storage</option>{storages.map((s) => <option key={s.title}>{s.title}</option>)}</Select>}</>} active={(access ? 1 : 0) + (status ? 1 : 0) + (storage ? 1 : 0)} onClear={() => { setAccess(""); setStatus(""); setStorage(""); }} rightOnPhone />
      {list.isError ? (
        <EmptyState icon={<CircleAlert size={20} />} title="Could not load the files" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{loadError(list.error)}</EmptyState>
      ) : list.isPending ? (
        <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={14} className="animate-spin" /> Loading the files…</p>
      ) : (
        <>
          {view === "grid" ? (
            files.length === 0 ? empty : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
                {files.map((f) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => setOpen(f.id)} className={cn("flex w-full flex-col overflow-hidden rounded-xl border bg-surface text-left shadow-card transition-colors hover:border-border-strong", open === f.id ? "border-accent-500" : f.status === "infected" ? "border-danger/50" : "border-border")}>
                      <span className="relative block aspect-[16/9] overflow-hidden border-b border-border">
                        <FileIcon name={f.original_filename} contentType={f.content_type} size="lg" />
                        {f.private && <span className="absolute left-2 top-2 flex h-6 items-center gap-1 rounded-md bg-surface/90 px-1.5 text-[11.5px] font-medium text-text-muted shadow-card"><Lock size={11} /> Private</span>}
                        {f.status !== "clean" && <span className="absolute right-2 top-2 rounded-md bg-surface/90 px-1.5 py-0.5 shadow-card"><Status tone={SCAN[f.status].tone} pulse={f.status === "pending"}>{SCAN[f.status].label}</Status></span>}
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
            <DataTable label="Files" rows={files} cols={cols} rowKey={(f) => f.id} onOpen={(f) => setOpen(f.id)} active={open} empty={empty}
              card={(f) => <span className="flex items-center gap-3"><FileIcon name={f.original_filename} contentType={f.content_type} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.original_filename}</span><span className="text-[12.5px] text-text-faint">{formatBytes(f.size_bytes)} · {rel(f.created_at)}</span></span><Status tone={SCAN[f.status].tone}>{SCAN[f.status].label}</Status></span>} />
          )}
          {list.hasNextPage && <div className="flex justify-center"><Button disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{list.isFetchingNextPage ? "Loading…" : "Show more"}</Button></div>}
        </>
      )}
      {openFile && (
        <Sheet label={openFile.original_filename} onClose={() => setOpen(null)} width={540}>
          <FileSheet key={openFile.id} f={openFile} onClose={() => setOpen(null)} />
        </Sheet>
      )}
    </>
  );
}

/* What a browser can show inline; the server serves exactly these inline too (filer_api._INLINE_ALLOWLIST). */
const PREVIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

function FileSheet({ f, onClose }: { f: FilerFileRow; onClose: () => void }) {
  const toast = useToast();
  const { openTable } = useWorkspace();
  const invalidate = useInvalidateFiles();
  const settings = useFilerSettings().form;
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<"preview" | "copy" | "download" | "delete" | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const usage = useQuery({ queryKey: keys.filerUsage(f.file_id), queryFn: () => filer.usage(f.file_id), staleTime: 10_000 });
  const canOpen = servable(f);
  const used = usage.data?.rows ?? [];
  const previewable = canOpen && PREVIEWABLE.has(f.content_type.toLowerCase());
  const kind = kindOf(f.content_type);

  /** The link is made only now, when someone asks for it. */
  const link = async (why: NonNullable<typeof busy>) => {
    setBusy(why);
    try {
      return await filer.url(f.file_id);
    } catch (e) {
      toast.error("Could not get a link to the file", actionError(e));
      return null;
    } finally {
      setBusy(null);
    }
  };
  const showPreview = async () => { const r = await link("preview"); if (r) setPreview(absoluteUrl(r.url)); };
  const copy = async () => {
    const r = await link("copy");
    if (!r) return;
    await copyText(absoluteUrl(r.url));
    toast.success(r.private ? "Signed link copied" : "Link copied", r.expires_in ? `Valid for ${Math.max(1, Math.round(r.expires_in / 60))} minutes.` : "Anyone with it can open the file.");
  };
  const download = async () => {
    const r = await link("download");
    if (!r) return;
    const a = document.createElement("a");
    a.href = absoluteUrl(r.url);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.download = f.original_filename;
    a.click();
  };
  const remove = async () => {
    setBusy("delete");
    try {
      await filer.remove(f.file_id);
      invalidate();
      toast.success("File deleted", settings ? `Purged from storage in ${settings.filer_purge_after_days} days.` : undefined);
      onClose();
    } catch (e) {
      toast.error("Could not delete the file", actionError(e));
      setConfirm(false);
    } finally {
      setBusy(null);
    }
  };

  return (
    <SheetFrame title={f.original_filename} subtitle={<span className="flex flex-wrap items-center gap-2">{formatBytes(f.size_bytes)} · {f.content_type}<Status tone={SCAN[f.status].tone} pulse={f.status === "pending"}>{SCAN[f.status].label}</Status></span>} onClose={onClose}
      footer={<>
        {f.status !== "deleted" && <Button variant="danger-ghost" icon={<Trash2 size={14} />} onClick={() => setConfirm(true)}>Delete</Button>}
        <span className="flex-1" />
        <Button icon={busy === "copy" ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />} disabled={!canOpen || busy !== null} onClick={() => void copy()}>Copy link</Button>
        <Button variant="primary" icon={busy === "download" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} disabled={!canOpen || busy !== null} onClick={() => void download()}>Download</Button>
      </>}>
      <div className="flex flex-col gap-6 p-4 sm:p-5">
        <div className="relative flex aspect-[16/10] items-center justify-center overflow-hidden rounded-xl border border-border bg-sunken">
          {preview
            ? (kind === "image" ? <img src={preview} alt={f.original_filename} className="max-h-full max-w-full object-contain" /> : <iframe src={preview} title={f.original_filename} className="h-full w-full border-0" />)
            : (
              <span className="contents">
                <FileIcon name={f.original_filename} contentType={f.content_type} size="lg" />
                {previewable && <Button size="sm" className="absolute bottom-3" icon={busy === "preview" ? <Loader2 size={13} className="animate-spin" /> : <Eye size={13} />} disabled={busy !== null} onClick={() => void showPreview()}>Preview</Button>}
              </span>
            )}
        </div>
        {f.status === "infected" && <p className="flex items-start gap-2 rounded-lg bg-danger-bg px-3 py-2 text-[12.5px] text-danger"><ShieldX size={14} className="mt-0.5 shrink-0" /> The scanner flagged it. It's never served, not even to admins.</p>}
        {f.status === "pending" && <p className="flex items-start gap-2 rounded-lg bg-sunken px-3 py-2 text-[12.5px] text-text-muted"><Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" /> Waiting for the scanner. It can be opened once it is clean.</p>}
        <Section title={usage.data ? `Used in · ${used.length}${usage.data.more ? "+" : ""}` : "Used in"} description={usage.data && !used.length ? "No row points at this file. Deleting it breaks nothing." : undefined}>
          {usage.isPending && <p className="flex items-center gap-2 text-[13px] text-text-faint"><Loader2 size={13} className="animate-spin" /> Looking…</p>}
          {usage.isError && <p className="text-[13px] text-text-muted">{loadError(usage.error)}</p>}
          {used.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {used.map((u) => <li key={`${u.table}.${u.field}.${u.id}`}><button type="button" onClick={() => openTable(u.table, u.id)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-hover"><span className="font-mono text-[12.5px]">{u.table}.{u.field}</span><span className="ml-auto truncate font-mono text-[12px] text-text-faint">{u.id}</span></button></li>)}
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
          ["Uploaded", `${f.created_by ?? "Unknown"} · ${formatDateTime(f.created_at)}`],
          ...(f.deleted_at ? [["Deleted", formatDateTime(f.deleted_at)] as [string, string]] : []),
        ]} />
      </div>
      {confirm && (
        <Confirm title={`Delete ${f.original_filename}?`} icon={<Trash2 size={16} className="text-danger" />} confirm={busy === "delete" ? "Deleting…" : "Delete"} danger onConfirm={() => void remove()} onClose={() => setConfirm(false)}>
          {used.length ? <p className="flex items-start gap-2 text-warning"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {plural(used.length, "row")}{usage.data?.more ? " or more" : ""} still point at it and will show a missing file.</p> : null}
          <p>It's marked deleted now and removed from <Mono>{f.storage}</Mono>{settings ? ` after ${settings.filer_purge_after_days} days` : " after the retention period"}.</p>
        </Confirm>
      )}
    </SheetFrame>
  );
}

/* ================= upload ================= */

type Pick = { file: File; error: string | null; state: "ready" | "sending" | "done" | "failed"; message?: string };
/** What the server accepts for a folder: "/"-separated names of letters, digits, _ and -, up to four deep. */
const FOLDER = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,3}$/;

function UploadDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const invalidate = useInvalidateFiles();
  const { form: settings } = useFilerSettings();
  const storages = useStorages().data;
  const [picks, setPicks] = useState<Pick[]>([]);
  const [priv, setPriv] = useState(true);
  const [storage, setStorage] = useState("");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const targets = (storages?.storages ?? []).filter((s) => s.uploads_enabled);
  const target = storage || storages?.default || "local";
  const publicOff = settings ? !settings.filer_allow_public_uploads : false;
  const isPrivate = priv || publicOff;
  const allowed = settings?.filer_allowed_content_types ?? [];
  const maxBytes = settings?.filer_max_upload_bytes ?? 0;
  const folder = path.trim().replace(/^\/+|\/+$/g, "");
  const folderError = folder && !FOLDER.test(folder) ? "Use letters, digits, - and _, with / between up to four folders." : null;

  const problem = (file: File) => {
    const type = file.type.split(";")[0].trim().toLowerCase();
    if (maxBytes > 0 && file.size > maxBytes) return `Larger than the ${formatBytes(maxBytes)} limit`;
    if (!type) return "The browser could not tell what type of file this is";
    return allowed.length && !allowed.includes(type) ? `${type} isn't allowed` : null;
  };
  const add = (list: FileList | null) => {
    if (!list) return;
    // copied now: the input is emptied right after this runs, and a FileList empties with it
    const chosen = Array.from(list).map((file): Pick => ({ file, error: problem(file), state: "ready" }));
    setPicks((ps) => [...ps, ...chosen]);
  };
  const good = picks.filter((p) => !p.error && p.state !== "done");
  const patch = (file: File, p: Partial<Pick>) => setPicks((ps) => ps.map((x) => (x.file === file ? { ...x, ...p } : x)));

  const start = async () => {
    setBusy(true);
    let done = 0;
    for (const p of good) {
      patch(p.file, { state: "sending", message: undefined });
      try {
        await uploadFile(p.file, { storage: target, private: isPrivate, path: folder || undefined });
        patch(p.file, { state: "done" });
        done += 1;
      } catch (e) {
        patch(p.file, { state: "failed", message: actionError(e) });
      }
    }
    setBusy(false);
    invalidate();
    if (done) toast.success(`${plural(done, "file")} uploaded`, "Files are served once the scan is clean.");
    if (done === good.length) onClose();
  };

  return (
    <Dialog title="Upload files" icon={<Upload size={16} />} onClose={busy ? () => undefined : onClose} size="md"
      footer={<><span className="mr-auto text-[12.5px] text-text-faint">{maxBytes > 0 ? `Max ${formatBytes(maxBytes)} each` : ""}</span><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!good.length || busy || !!folderError || !settings} onClick={() => void start()} icon={busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}>Upload {good.length ? plural(good.length, "file") : ""}</Button></>}>
      <div className="flex flex-col gap-4">
        <button type="button" onClick={() => input.current?.click()} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
          className={cn("flex flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors", over ? "border-accent-500 bg-selected" : "border-border-strong hover:bg-hover")}>
          <Upload size={22} className="text-text-faint" />
          <span className="text-[13.5px] font-medium">Drop files here, or click to choose</span>
          <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        </button>
        {picks.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {picks.map((p, i) => (
              <li key={i} className={cn("flex items-center gap-3 rounded-lg border px-3 py-2", p.error || p.state === "failed" ? "border-danger/40 bg-danger-bg/50" : "border-border")}>
                <FileIcon name={p.file.name} contentType={p.file.type} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{p.file.name}</span>
                  {p.error || p.message ? <span className="text-[12px] text-danger">{p.error ?? p.message}</span> : <span className="text-[12px] text-text-faint">{formatBytes(p.file.size)} · {p.file.type || "unknown type"}</span>}
                </span>
                {p.state === "sending" && <Loader2 size={15} className="animate-spin text-text-faint" />}
                {p.state === "done" && <Check size={15} className="text-success" />}
                {!busy && p.state !== "done" && <IconButton size="xs" label="Remove" icon={<X size={13} />} onClick={() => setPicks((ps) => ps.filter((_, k) => k !== i))} />}
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Folder" htmlFor="up-path" error={folderError} hint={folderError ? undefined : "Optional, like hr/contracts."}><Input id="up-path" mono value={path} onChange={(e) => setPath(e.target.value)} placeholder="ungrouped" invalid={!!folderError} /></Field>
          <Field label="Storage" htmlFor="up-st"><Select id="up-st" value={target} onChange={(e) => setStorage(e.target.value)}>{targets.length ? targets.map((s) => <option key={s.title}>{s.title}</option>) : <option>{target}</option>}</Select></Field>
        </div>
        <label className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 text-[13px]">
          <span><span className="font-medium">Private</span><span className="block text-[12.5px] text-text-faint">{publicOff ? "Served through signed links that expire. Public uploads are turned off in the settings." : isPrivate ? "Served only through signed links that expire." : "Anyone with the link can open it."}</span></span>
          <Switch checked={isPrivate} disabled={publicOff} onChange={setPriv} label="Private" />
        </label>
      </div>
    </Dialog>
  );
}
