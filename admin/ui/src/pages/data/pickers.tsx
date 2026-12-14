import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Link2, Loader2, Paperclip, Search, Upload } from "lucide-react";
import { filer, rows as rowsApi } from "@/api/endpoints";
import { uploadFile } from "@/api/upload";
import { actionError } from "@/api/errors";
import type { FilerFileRow, Row, SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { useDebounced } from "../../lib/hooks";
import { formatBytes } from "../../lib/format";
import { FILES_TABLE, fileName } from "../../data/fileNames";
import { fetchRowsById, knownLabel, rememberNames, shortId, tableOfStem, useRefLabelVersion } from "../../data/refs";
import { useRowOptions } from "../../data/refOptions";
import { loadParents, parentOwner } from "../../data/parents";
import { CONTROL, Select } from "../../ui/Inputs";
import { Popover } from "../../ui/Popover";
import { useToast } from "../../ui/Toast";

/* Pickers for the three kinds of column that point at something else: a row of a table (REFERENCE, and a child
   table's parent), and a file. Each is a button that opens a searchable list, fetched a page at a time and
   extended as the list is scrolled, so a table of any size can be searched without loading it. */

/** Close enough to the end of a scrolled list that the next page should be asked for. */
const NEAR_END = 60;

function nearEnd(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END;
}

/** The "Loading more…" line at the foot of a list, with a button as well for whoever cannot scroll. */
function MoreRow({ hasMore, loading, onMore }: { hasMore: boolean; loading: boolean; onMore: () => void }) {
  if (!hasMore) return null;
  return (
    <button type="button" onClick={onMore} disabled={loading} className="flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-2 text-[12.5px] text-text-faint hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent">
      {loading ? <><Loader2 size={13} className="animate-spin" /> Loading more…</> : "Load more"}
    </button>
  );
}

/** The box of a picker: the chosen value, or a prompt. Opens the list on click. */
function Trigger({ id, icon, text, hint, invalid, disabled, onClick, btn }: { id: string; icon: React.ReactNode; text: string | null; hint?: string; invalid?: boolean; disabled?: boolean; onClick: () => void; btn: React.RefObject<HTMLButtonElement | null> }) {
  return (
    <button ref={btn} id={id} type="button" disabled={disabled} onClick={onClick} aria-invalid={invalid} aria-haspopup="listbox" className={cn(CONTROL, "flex h-8 items-center gap-2 px-2.5 text-left max-sm:h-10", invalid && "border-danger")}>
      {icon}
      <span className={cn("min-w-0 flex-1 truncate", !text && "text-text-faint")}>{text ?? hint}</span>
    </button>
  );
}

function SearchBox({ value, onChange, placeholder, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; onEnter?: () => void }) {
  return (
    <div className="relative mb-1">
      <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
      <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onEnter?.(); } }} placeholder={placeholder} aria-label={placeholder} className={cn(CONTROL, "h-8 pl-8 max-sm:h-10")} />
    </div>
  );
}

/** Any table's rows: search by typing, scroll for more. `valueKey` is a unique column to store instead of the id. */
export function RowPicker({ id, table, noun, value, onChange, valueKey, required, invalid, disabled }: { id: string; table: string | undefined; noun: string; value: string | null; onChange: (v: string | null) => void; valueKey?: string | null; required?: boolean; invalid?: boolean; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  useRefLabelVersion();
  const { options, loading, loadingMore, hasMore, loadMore } = useRowOptions({ table, key: valueKey, term: q, enabled: open });
  // The chosen row's name, fetched when it is not on a page the picker has shown.
  useEffect(() => {
    if (table && value && !valueKey && !knownLabel(table, value)) void fetchRowsById(table, [value]).catch(() => undefined);
  }, [table, value, valueKey]);
  const label = !value ? null : valueKey ? value : (table ? knownLabel(table, value) : null) ?? `${shortId(value)}`;
  const pick = (v: string | null) => {
    onChange(v);
    setOpen(false);
    setQ("");
  };
  return (
    <>
      <Trigger id={id} btn={btn} disabled={disabled || !table} invalid={invalid} onClick={() => setOpen((v) => !v)} icon={<Link2 size={13} className="shrink-0 text-text-faint" />} text={label} hint={table ? `Choose ${noun}…` : `${noun} is not available`} />
      <Popover anchor={btn.current} open={open} onClose={() => { setOpen(false); setQ(""); }} width={Math.max(280, btn.current?.offsetWidth ?? 0)} title={`Choose ${noun}`} className="p-1.5">
        <SearchBox value={q} onChange={setQ} placeholder={`Search ${noun}…`} onEnter={() => options[0] && pick(options[0].value)} />
        <div className="max-h-64 overflow-y-auto" role="listbox" aria-label={noun} onScroll={(e) => { if (hasMore && nearEnd(e.currentTarget)) loadMore(); }}>
          {!required && (
            <button type="button" onClick={() => pick(null)} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] text-text-faint hover:bg-hover">
              None
            </button>
          )}
          {options.map((r) => (
            <button key={r.id} type="button" role="option" aria-selected={r.value === value} onClick={() => pick(r.value)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5", r.value === value && "bg-selected")}>
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="shrink-0 font-mono text-[11.5px] text-text-faint" title={r.id}>…{r.id.slice(-6)}</span>
              {r.value === value && <Check size={13} className="text-accent-700 dark:text-accent-300" />}
            </button>
          ))}
          {options.length === 0 && !loading && <p className="px-2 py-3 text-[13px] text-text-faint">{q ? `No ${noun} matches “${q}”.` : `No ${noun} rows yet.`}</p>}
          {loading && options.length === 0 && <p className="px-2 py-3 text-[13px] text-text-faint">Searching…</p>}
          <MoreRow hasMore={hasMore} loading={loadingMore} onMore={loadMore} />
        </div>
      </Popover>
    </>
  );
}

/** A REFERENCE field: the rows of the table it points at. A reference to a unique field stores that field's value. */
export function RefPicker({ field: f, value, onChange, invalid, id }: { field: SchemaField; value: string | null; onChange: (v: unknown) => void; invalid?: boolean; id: string }) {
  const table = tableOfStem(f.target);
  return <RowPicker id={id} table={table} noun={f.target ?? "rows"} value={value} onChange={onChange} valueKey={f.target_field && f.target_field !== "id" ? f.target_field : null} required={f.required} invalid={invalid} />;
}

/** A child table's parent: which of its parent tables (when it has several), then which row of that table. */
export function ParentControl({ id, parents, value, onChange, invalid }: { id: string; parents: string[]; value: string | null; onChange: (v: string | null) => void; invalid?: boolean }) {
  useRefLabelVersion();
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const key = parents.join("|");
  // An existing row: find out which parent table its parent is in.
  useEffect(() => {
    if (value && !parentOwner(value)) void loadParents(parents, [{ parent: value } as Row]).then(() => setChosen(parentOwner(value)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, key]);
  const table = (value ? parentOwner(value) : undefined) ?? chosen ?? parents[0];
  if (!parents.length) return null;
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      {parents.length > 1 && (
        <Select aria-label="Parent table" value={table} onChange={(e) => { setChosen(e.target.value); onChange(null); }} className="sm:w-52 sm:shrink-0">
          {parents.map((t) => <option key={t} value={t}>{t}</option>)}
        </Select>
      )}
      <div className="min-w-0 flex-1">
        <RowPicker id={id} table={table} noun={table} value={value} onChange={onChange} required invalid={invalid} />
      </div>
    </div>
  );
}

/* ---------- files ---------- */

interface FilePage {
  rows: FilerFileRow[];
  next: string | null;
}

/** A FILE field: pick a file already uploaded (search by name, scroll for more) or upload a new one. */
export function FilePicker({ id, value, onChange, invalid, required }: { id: string; value: string | null; onChange: (v: string | null) => void; invalid?: boolean; required?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const qc = useQueryClient();
  useRefLabelVersion();
  const term = useDebounced(q.trim(), 200);
  const list = useInfiniteQuery({
    queryKey: ["file-options", term],
    enabled: open,
    staleTime: 10_000,
    placeholderData: keepPreviousData,
    initialPageParam: null as string | null,
    getNextPageParam: (last: FilePage) => last.next,
    queryFn: async ({ pageParam }): Promise<FilePage> => {
      const page = await filer.files({ q: term, after: pageParam, limit: 30 });
      rememberNames(FILES_TABLE, page.rows.map((r) => [r.file_id, r.original_filename] as [string, string]));
      return { rows: page.rows, next: page.next_cursor };
    },
  });
  const files = useMemo(() => list.data?.pages.flatMap((p) => p.rows) ?? [], [list.data]);
  // The chosen file's name, fetched when it is not one of the files shown.
  useEffect(() => {
    if (value && !fileName(value)) {
      rowsApi
        .list({ table: FILES_TABLE, filters: { file_id: { eq: value } }, limit: 1, with_total: false })
        .then(({ rows }) => { if (rows[0]) rememberNames(FILES_TABLE, [[value, String(rows[0].original_filename ?? value)]]); })
        .catch(() => undefined); // the file id stays as its name
    }
  }, [value]);
  const pick = (v: string | null) => {
    onChange(v);
    setOpen(false);
    setQ("");
  };
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const r = await uploadFile(file);
      rememberNames(FILES_TABLE, [[r.file_id, file.name]]);
      void qc.invalidateQueries({ queryKey: ["file-options"] });
      pick(r.file_id);
      toast.success(`${file.name} uploaded`);
    } catch (e) {
      toast.error("Could not upload", actionError(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const text = value ? fileName(value) ?? `${shortId(value)}` : null;
  return (
    <>
      <Trigger id={id} btn={btn} invalid={invalid} onClick={() => setOpen((v) => !v)} icon={busy ? <Loader2 size={13} className="shrink-0 animate-spin text-text-faint" /> : <Paperclip size={13} className="shrink-0 text-text-faint" />} text={text} hint="Choose or upload a file…" />
      <input ref={input} type="file" className="hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
      <Popover anchor={btn.current} open={open} onClose={() => { setOpen(false); setQ(""); }} width={Math.max(300, btn.current?.offsetWidth ?? 0)} title="Choose a file" className="p-1.5">
        <SearchBox value={q} onChange={setQ} placeholder="Search files by name…" />
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium text-accent-700 hover:bg-hover dark:text-accent-300 max-sm:py-2.5">
          <Upload size={13} /> Upload a new file…
        </button>
        <div className="max-h-64 overflow-y-auto" role="listbox" aria-label="Files" onScroll={(e) => { if (list.hasNextPage && !list.isFetchingNextPage && nearEnd(e.currentTarget)) void list.fetchNextPage(); }}>
          {!required && (
            <button type="button" onClick={() => pick(null)} className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[13px] text-text-faint hover:bg-hover">
              No file
            </button>
          )}
          {files.map((r) => (
            <button key={r.file_id} type="button" role="option" aria-selected={r.file_id === value} onClick={() => pick(r.file_id)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5", r.file_id === value && "bg-selected")}>
              <span className="min-w-0 flex-1 truncate">{r.original_filename}</span>
              <span className="shrink-0 text-[11.5px] text-text-faint">{formatBytes(r.size_bytes)}</span>
              {r.file_id === value && <Check size={13} className="text-accent-700 dark:text-accent-300" />}
            </button>
          ))}
          {files.length === 0 && !list.isFetching && <p className="px-2 py-3 text-[13px] text-text-faint">{term ? `No file matches “${term}”.` : "No files uploaded yet."}</p>}
          {list.isFetching && files.length === 0 && <p className="px-2 py-3 text-[13px] text-text-faint">Searching…</p>}
          <MoreRow hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => void list.fetchNextPage()} />
        </div>
      </Popover>
    </>
  );
}
