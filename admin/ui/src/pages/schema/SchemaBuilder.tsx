import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, AlertTriangle, ArrowRight, Check, ChevronDown, Copy, CornerDownLeft, Database, FileCode2, FilePlus2, Lock, MoreVertical,
  Pencil, Puzzle, Redo2, RotateCcw, Rows3, SlidersHorizontal, Sparkles, Trash2, Undo2, X,
} from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { DEFAULT_LENGTH, isListable, nextFieldId, typeSummary } from "../../lib/fieldTypes";
import { formatNumber, plural } from "../../lib/format";
import { copyText, isEditableTarget, useBelowLg, useBelowXl, useDebounced, useLocalState, usePhone, useStepThrough } from "../../lib/hooks";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { schemaFiles as schemaApi, tables as tablesApi } from "@/api/endpoints";
import { keys } from "@/api/query";
import type { LayoutBreak, SchemaWorkspaceResponse } from "@/api/types";
import { fromFile } from "@/api/schemaFile";
import { fileKey, tableName, useSchemaWorkspace, type SchemaFile } from "../../data/schemaFiles";
import { useWorkspace } from "../../data/workspace";
import { optionUsage as usageOf } from "./impact";
import { usePageCrumb } from "../../shell/crumbs";
import { Badge } from "../../ui/Badge";
import { Button, IconButton, Kbd } from "../../ui/Button";
import { Field, Input, Switch } from "../../ui/Inputs";
import { MenuItem, MenuSep, Popover } from "../../ui/Popover";
import { Dialog, Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { useToast } from "../../ui/Toast";
import { ItemHeader } from "../ItemHeader";
import { FieldList, TypeTile } from "./FieldList";
import { FileList } from "./FileList";
import { Inspector } from "./Inspector";
import { FileExplorer, NewFileDialog, type FileEntry } from "./Files";
import { IndexesPanel, JsonPanel, RelationsPanel, ReviewDialog } from "./Panels";
import { layoutIssues, needsIdentifier, plan, toDisk, validate, type Issue } from "./logic";
import { breakKey, deriveRows, extractFields, isBreakId, rowId, type Row } from "./rows";
import { BreakInspector, FieldDock, LayoutPanel } from "./Layout";
import { Confirm } from "../kit";
import { PatchedFields, PatchesPanel, patchesOn } from "./Patches";
import { actionError, loadError } from "@/api/errors";
import { sideWheel } from "../../lib/sideWheel";
import { finalTableName, tableNameError, typedTableName } from "../../lib/tableName";

/* Drafts live in localStorage per file, so a half-finished schema
   survives a reload, a page switch, or a closed laptop. Nothing is written to
   the plugin's schema file until Review & apply. */

const errorText = actionError;

type Draft = { file: SchemaFile; isNew?: boolean };
type Doc = { file: SchemaFile; rows: Row[] };

const sameFile = (a: SchemaFile, b: SchemaFile) => a.name === b.name && JSON.stringify(toDisk(a)) === JSON.stringify(toDisk(b));
const withFields = (file: SchemaFile, fields: SchemaField[]): SchemaFile => ({ ...file, content: { ...file.content, fields } });

/* ---------- undo / redo ---------- */
function useDoc(init: () => Doc) {
  const [h, setH] = useState(() => ({ past: [] as Doc[], now: init(), future: [] as Doc[] }));
  const meta = useRef({ tag: "", at: 0 });
  const commit = useCallback((fn: (d: Doc) => Doc, tag = "") => {
    const t = Date.now();
    const coalesce = !!tag && tag === meta.current.tag && t - meta.current.at < 1200;
    meta.current = { tag, at: t };
    setH((s) => {
      const next = fn(s.now);
      if (next === s.now) return s;
      return { past: coalesce ? s.past : [...s.past.slice(-80), s.now], now: next, future: [] };
    });
  }, []);
  const undo = useCallback(() => {
    meta.current = { tag: "", at: 0 };
    setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future] } : s));
  }, []);
  const redo = useCallback(() => {
    meta.current = { tag: "", at: 0 };
    setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1) } : s));
  }, []);
  const reset = useCallback((d: Doc) => setH({ past: [], now: d, future: [] }), []);
  return { doc: h.now, commit, undo, redo, reset, canUndo: h.past.length > 0, canRedo: h.future.length > 0 };
}

/* ================= page ================= */

export function SchemaBuilder() {
  const ws = useSchemaWorkspace();
  const plugins = useQuery({ queryKey: ["schema-plugins"], queryFn: () => tablesApi.plugins("schema_builder"), staleTime: 60_000 });
  usePageCrumb(null, []);
  if (ws.loading) return <p className="flex flex-1 items-start gap-2 p-6 text-[13px] text-text-faint">Reading the schema files…</p>;
  if (ws.error)
    return (
      <div className="m-6 flex max-w-xl flex-1 items-start gap-3 self-start rounded-xl border border-danger/40 bg-danger-bg p-4 text-[13px] text-danger">
        <AlertCircle size={18} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">The schema files could not be read.</p>
          <p className="mt-0.5 break-words text-[12.5px]">{loadError(ws.error)}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={ws.reload}>Try again</Button>
      </div>
    );
  return <SchemaWorkspace files={ws.files} pending={ws.pending} plugins={plugins.data ?? [...new Set(ws.files.map((f) => f.plugin))].sort()} />;
}

function SchemaWorkspace({ files, pending: behind, plugins }: { files: SchemaFile[]; pending: Set<string>; plugins: string[] }) {
  const { schemaKey, openSchema, openTable } = useWorkspace();
  const qc = useQueryClient();
  const toast = useToast();
  const [drafts, setDrafts] = useLocalState<Record<string, Draft>>("arc-admin-schema-drafts", {});
  const [filesPop, setFilesPop] = useState(false);
  const [dialog, setDialog] = useState<null | "new" | "rename" | "delete">(null);
  /** Where to land in the next editor: the Patches tab of a table, with one plugin's block open. */
  const [goto, setGoto] = useState<{ key: string; tab: Tab; plugin?: string } | null>(null);

  const newFiles = useMemo(() => Object.entries(drafts).filter(([, d]) => d.isNew).map(([key, d]) => ({ key, file: d.file })), [drafts]);
  const world = useMemo(() => [...files, ...newFiles.map((x) => x.file)], [files, newFiles]);
  const exists = (k: string | null) => !!k && (files.some((f) => fileKey(f) === k) || !!drafts[k]?.isNew);
  // Without a file in the address bar the page is the list of files.
  const active: string | null = exists(schemaKey) ? schemaKey : null;

  useEffect(() => {
    if (schemaKey === "new") {
      setDialog("new");
      openSchema(active, true); // replaced, so Back does not open the dialog again
    }
  }, [schemaKey, active, openSchema]);

  const entries: FileEntry[] = useMemo(() => {
    const out: FileEntry[] = files.map((f) => {
      const key = fileKey(f);
      const d = drafts[key];
      const dirty = !!d && !sameFile(d.file, f);
      const status = dirty ? "draft" : !f.applied ? "unmigrated" : behind.has(tableName(f)) ? "pending" : "sync";
      return { key, file: d?.file ?? f, status, changes: dirty ? plan(f.applied ? f : null, d.file, world).length : 0 };
    });
    for (const n of newFiles) out.push({ key: n.key, file: n.file, status: "new", changes: 0 });
    // a patch names the plugin that owns its table, or none: its schema file is not loaded
    for (const e of out) if (e.file.kind === "patches") e.target = world.find((f) => f.kind === "schemas" && f.name === e.file.name)?.plugin ?? null;
    return out;
  }, [files, drafts, newFiles, world, behind]);

  const saved = files.find((f) => fileKey(f) === active) ?? null;
  const draft = active ? drafts[active] : undefined;
  const current = draft?.file ?? saved ?? (active ? newFiles.find((n) => n.key === active)?.file ?? null : null);

  const putDraft = useCallback(
    (key: string, file: SchemaFile | null, isNew?: boolean) =>
      setDrafts((d) => {
        const next = { ...d };
        if (file) next[key] = { file, ...(isNew ? { isNew } : {}) };
        else delete next[key];
        return next;
      }),
    [setDrafts],
  );

  /** A click in the file list. A patch opens the Patches tab of the table it patches, where it is edited; one whose
   *  table is not loaded has no such page, so it opens on its own. */
  const select = (k: string) => {
    const hit = entries.find((e) => e.key === k);
    const owner = hit?.file.kind === "patches" ? world.find((f) => f.kind === "schemas" && f.name === hit.file.name) : undefined;
    if (hit && owner) {
      setGoto({ key: fileKey(owner), tab: "patches", plugin: hit.file.plugin });
      openSchema(fileKey(owner));
    } else {
      setGoto(null);
      openSchema(k);
    }
    setFilesPop(false);
  };

  const create = (f: SchemaFile) => {
    const key = fileKey(f);
    putDraft(key, f, true);
    setDialog(null);
    openSchema(key);
    toast.success(`${f.kind === "patches" ? `Patch for ${f.name}` : f.name} created`, "It's a draft until you review and apply it.");
  };

  const refreshFiles = () => Promise.all([qc.invalidateQueries({ queryKey: keys.schemaWorkspace }), qc.invalidateQueries({ queryKey: keys.plan }), qc.invalidateQueries({ queryKey: keys.tableMeta })]);

  const rename = async (to: string) => {
    if (!current) return;
    if (!saved) {
      // brand-new file: just re-key the draft
      const nf = { ...current, name: to };
      setDrafts((d) => {
        const n = { ...d };
        delete n[active!];
        n[fileKey(nf)] = { file: nf, isNew: true };
        return n;
      });
      openSchema(fileKey(nf));
      setDialog(null);
      return;
    }
    try {
      const done = await schemaApi.rename(saved.plugin, saved.name, to, true);
      await refreshFiles();
      putDraft(active!, null);
      openSchema(fileKey({ ...saved, name: to }));
      setDialog(null);
      toast.success(`Renamed to ${to}`, done.message ? `${done.old_table} → ${done.new_table}. The rows moved with it.` : undefined);
    } catch (e) {
      toast.error("Could not rename", errorText(e));
    }
  };

  const remove = async () => {
    if (!current || !active) return;
    try {
      let left: string | undefined;
      if (saved) {
        if (saved.kind === "patches") {
          await schemaApi.deletePatch(saved.plugin, saved.name);
          left = `The columns it added to ${tableName(current)} stay in the database.`;
        } else {
          const r = await schemaApi.deleteSchema(saved.plugin, saved.name);
          // `r.table` and the counts come from a server that knows what stays behind; an older one answers just ok.
          if (r.in_database !== false) left = `${r.table ?? tableName(current)} stays in the database${r.rows != null ? ` with ${plural(r.rows, "row")}` : ""}${r.in_database === true ? ", out of the Data Browser" : ""}. Drop it with arc pgdb migrate --allow-drops.`;
        }
        await refreshFiles();
      }
      putDraft(active, null);
      setDialog(null);
      openSchema(null, true);
      toast.success(saved ? `${current.name} file deleted` : "Draft discarded", left);
    } catch (e) {
      toast.error("Could not delete", errorText(e));
    }
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || document.querySelector("[aria-modal='true'],[role='dialog']")) return;
      if (e.key === "[") {
        e.preventDefault();
        if (active) setFilesPop((v) => !v);
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [active]);

  // In the order of the drop-down: by plugin, tables with tables and (one whose table is missing) patches with patches.
  const activeKind = entries.find((e) => e.key === active)?.file.kind;
  const inOrder = useMemo(() => entries.filter((e) => e.file.kind === activeKind).sort((a, b) => a.file.plugin.localeCompare(b.file.plugin)).map((e) => e.key), [entries, activeKind]);
  const stepRef = useStepThrough(inOrder, active, select);

  const toList = () => { setFilesPop(false); setGoto(null); openSchema(null); };
  const explorerEl = <FileExplorer entries={entries} active={active ?? ""} onSelect={select} onNew={() => { setFilesPop(false); setDialog("new"); }} onAll={toList} autoFocus />;
  const header: FileHeader = (name, sub, actions) => (
    <ItemHeader name={name} back={toList} backLabel="Back to all schema files" picker={explorerEl} pickerLabel="Jump to another file" open={filesPop} setOpen={setFilesPop} stepRef={stepRef} sub={sub} actions={actions} />
  );

  return (
    <div className="flex min-h-0 flex-1">
      {current && active ? (
        <SchemaEditor
          key={active}
          fileKeyStr={active}
          goto={goto && goto.key === active ? goto : null}
          onOpenFile={(k) => { setGoto(null); openSchema(k); }}
          saved={saved}
          initial={current}
          isNew={!saved}
          behind={!!saved && saved.applied && behind.has(tableName(saved))}
          world={world}
          header={header}
          onDraft={(f) => putDraft(active, f && (!saved || !sameFile(f, saved)) ? f : !saved ? current : null, !saved)}
          onApplied={(f) => {
            // show the applied file at once; the refetch below confirms it
            qc.setQueryData<SchemaWorkspaceResponse>(keys.schemaWorkspace, (old) => {
              const entry = { plugin: f.plugin, kind: f.kind, name: f.name, content: fromFile(toDisk(f)), applied: true, read_only: false };
              const rest = (old?.files ?? []).filter((x) => !(x.plugin === f.plugin && x.kind === f.kind && x.name === f.name));
              return { files: [...rest, entry] };
            });
            putDraft(active, null);
            void refreshFiles();
          }}
          onBrowse={() => openTable(tableName(current))}
          onNew={() => setDialog("new")}
          onRequest={setDialog}
          onOpenStem={(stem) => {
            const hit = world.find((f) => f.kind === "schemas" && f.name === stem);
            if (hit) openSchema(fileKey(hit));
          }}
        />
      ) : (
        <FileList entries={entries} missing={schemaKey && schemaKey !== "new" && !dialog ? schemaKey : null} onSelect={select} onNew={() => setDialog("new")} />
      )}
      {dialog === "new" && <NewFileDialog files={world} plugins={plugins} defaultPlugin={current?.plugin ?? ""} onClose={() => setDialog(null)} onCreate={create} />}
      {dialog === "rename" && current && <RenameDialog file={current} saved={saved} dirty={!!draft && !!saved && !sameFile(draft.file, saved)} world={world} onClose={() => setDialog(null)} onRename={rename} />}
      {dialog === "delete" && current && <DeleteFileDialog file={current} saved={saved} world={world} onClose={() => setDialog(null)} onDelete={remove} />}
    </div>
  );
}

/* ================= editor ================= */

const CARD = "overflow-hidden rounded-xl border border-border bg-surface shadow-card";

/** The open file's header: back to the list, its name as a drop-down of the other files, and its actions. */
type FileHeader = (name: string, sub: React.ReactNode, actions: React.ReactNode) => React.ReactNode;

type Tab = "fields" | "patches" | "indexes" | "relations" | "layout" | "json";

function SchemaEditor({
  fileKeyStr, goto, onOpenFile, saved, initial, isNew, behind, world, header, onDraft, onApplied, onBrowse, onNew, onRequest, onOpenStem,
}: {
  fileKeyStr: string;
  /** Open on this tab, with this plugin's patch expanded (a click on a patch in the file list). */
  goto: { tab: Tab; plugin?: string } | null;
  /** Open another file in the editor, by its key. */
  onOpenFile: (key: string) => void;
  saved: SchemaFile | null;
  initial: SchemaFile;
  isNew: boolean;
  /** Saved and migrated before, but the file on disk is ahead of the database. */
  behind: boolean;
  world: SchemaFile[];
  header: FileHeader;
  onDraft: (f: SchemaFile | null) => void;
  onApplied: (f: SchemaFile) => void;
  onBrowse: () => void;
  /** Opens the "new schema or patch" dialog. */
  onNew: () => void;
  onRequest: (d: "rename" | "delete") => void;
  onOpenStem: (stem: string) => void;
}) {
  const toast = useToast();
  const phone = usePhone();
  const belowXl = useBelowXl();
  const { doc, commit, undo, redo, reset, canUndo, canRedo } = useDoc(() => ({ file: initial, rows: deriveRows(initial.content.fields) }));
  const file = doc.file;
  const c = file.content;
  const isPatch = file.kind === "patches";
  const readOnly = !!file.readOnly;
  const table = tableName(file);
  const [tab, setTab] = useState<Tab>(goto?.tab ?? "fields");
  const [openPatch, setOpenPatch] = useState<string | null>(goto?.plugin ?? null);
  useEffect(() => {
    if (!goto) return;
    setTab(goto.tab);
    setOpenPatch(goto.plugin ?? null);
  }, [goto]);
  const [selected, setSelected] = useState<string | null>(() => c.fields[0]?.id ?? null);
  const [sheet, setSheet] = useState(false);
  // Fields ticked for a bulk action (a long press on a phone, a checkbox on a wide screen).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [askDelete, setAskDelete] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [optsOpen, setOptsOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [review, setReview] = useState(false);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const optsBtn = useRef<HTMLButtonElement>(null);
  const problemsBtn = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  usePageCrumb(
    <>
      {isPatch ? <Puzzle size={14} className="text-text-faint" /> : <FileCode2 size={14} className="text-text-faint" />}
      <span>{file.name}</span>
      {isPatch && <span className="text-text-faint">patch · {file.plugin}</span>}
    </>,
    [file.name, isPatch, file.plugin],
  );

  // persist the draft
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onDraft(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const all = useMemo(() => world.map((f) => (fileKey(f) === fileKeyStr ? file : f)).concat(world.some((f) => fileKey(f) === fileKeyStr) ? [] : [file]), [world, file, fileKeyStr]);
  const base = saved?.applied ? saved : null;
  // other plugins' patches on this table (read-only here), and the names this table already has from other files
  const patchFiles = useMemo(() => (isPatch ? [] : patchesOn(file, all)), [isPatch, file, all]);
  const issues = useMemo(
    () => [...validate(file, all), ...layoutIssues(doc.rows.map((r) => ({ entry: r.kind === "break" ? r.brk : { field: r.field.name || r.field.id }, id: rowId(r) })))],
    [file, all, doc.rows],
  );
  const ops = useMemo(() => plan(base, file, all), [base, file, all]);
  const errors = issues.filter((x) => x.level === "error");
  const destructive = ops.filter((o) => o.destructive).length;
  const dirty = !saved || !sameFile(file, saved);
  const pending = dirty || !saved?.applied || behind;
  // What the rows already in the table say about the draft: how many there are, and rows per option.
  const patchRemoved = isPatch ? (saved?.content.fields ?? []).filter((f) => !c.fields.some((x) => x.id === f.id)).map((f) => f.id) : undefined;
  const draftJson = useDebounced(JSON.stringify(toDisk(file)), 600);
  const impactQuery = useQuery({
    queryKey: [...keys.impact(table, draftJson), "editor"],
    queryFn: () => schemaApi.impact(table, JSON.parse(draftJson), patchRemoved),
    enabled: !!saved?.applied && !!c.fields.length,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const impact = impactQuery.data;
  const rowCount: number | null = impact?.applied ? impact.row_count : null;
  const baseTable = isPatch ? world.find((f) => f.kind === "schemas" && f.name === file.name) ?? null : null;
  // the audit trail a field's audit switches belong to: a patch's is its table's
  const audited = isPatch ? !!baseTable?.content.audit : !!c.audit;

  const savedById = useMemo(() => new Map((base?.content.fields ?? []).map((f) => [f.id, f])), [base]);
  const removed = useMemo(() => (base?.content.fields ?? []).filter((f) => !c.fields.some((x) => x.id === f.id)), [base, c.fields]);
  const statusOf = useCallback((f: SchemaField) => {
    if (!base) return null;
    const s = savedById.get(f.id);
    if (!s) return "new" as const;
    // Moving a break above a field is a layout change, not an edit of the field.
    const bare = (x: SchemaField) => JSON.stringify({ ...x, breaks: undefined });
    return bare(s) !== bare(f) ? ("edited" as const) : null;
  }, [base, savedById]);
  const field = c.fields.find((f) => f.id === selected) ?? null;
  const selectedBreak = isBreakId(selected) ? (doc.rows.find((r): r is Extract<Row, { kind: "break" }> => r.kind === "break" && r.key === selected) ?? null) : null;

  /* ---- mutations ---- */
  const setRows = (rows: Row[], tag = "") => commit((d) => ({ rows, file: withFields(d.file, extractFields(rows)) }), tag);
  const patchContent = (patch: Partial<SchemaFile["content"]>) => commit((d) => ({ ...d, file: { ...d.file, content: { ...d.file.content, ...patch } } }));
  const patchField = (id: string, patch: Partial<SchemaField>) => {
    commit((d) => {
      // a table has one primary key: making this field it takes the key off the others
      const rows = d.rows.map((r) => {
        if (r.kind !== "field") return r;
        if (r.field.id === id) return { ...r, field: { ...r.field, ...patch } };
        return patch.primary_key ? { ...r, field: { ...r.field, primary_key: undefined } } : r;
      });
      return { rows, file: withFields(d.file, extractFields(rows)) };
    }, `f:${id}:${Object.keys(patch).sort().join(",")}`);
  };
  const allIds = () => [...c.fields, ...removed, ...(baseTable?.content.fields ?? [])];
  const patchBreak = (key: string, patch: Partial<LayoutBreak>) =>
    commit((d) => {
      const rows = d.rows.map((r) => (r.kind === "break" && r.key === key ? { ...r, brk: { ...r.brk, ...patch } } : r));
      return { rows, file: withFields(d.file, extractFields(rows)) };
    }, `b:${key}:${Object.keys(patch).sort().join(",")}`);
  const addBreak = (kind: LayoutBreak["break"]) => {
    const rows = doc.rows.slice();
    const i = selected ? rows.findIndex((r) => rowId(r) === selected) : -1;
    const row: Row = { kind: "break", key: breakKey(), brk: kind === "column" ? { break: "column" } : { break: kind, label: kind === "tab" ? "New tab" : "New section" } };
    rows.splice(i === -1 ? rows.length : i + 1, 0, row);
    setRows(rows);
    setSelected(row.key);
    setTab("fields");
    if (belowXl) setSheet(true);
    if (kind !== "column") requestAnimationFrame(() => requestAnimationFrame(() => { const el = document.getElementById("brk-label") as HTMLInputElement | null; el?.focus(); el?.select(); }));
  };
  const moveRow = (key: string, by: -1 | 1) => {
    const rows = doc.rows.slice();
    const i = rows.findIndex((r) => rowId(r) === key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= rows.length) return;
    const [r] = rows.splice(i, 1);
    rows.splice(j, 0, r);
    setRows(rows);
  };
  const insertAfter = (fields: SchemaField[], afterId: string | null) => {
    const rows = doc.rows.slice();
    const i = afterId ? rows.findIndex((r) => rowId(r) === afterId) : -1;
    rows.splice(i === -1 ? rows.length : i + 1, 0, ...fields.map((f) => ({ kind: "field" as const, field: f })));
    setRows(rows);
  };
  const addBlank = () => {
    const f: SchemaField = { id: nextFieldId(allIds()), name: "", type: "STRING", length: DEFAULT_LENGTH };
    insertAfter([f], selected);
    setSelected(f.id);
    setTab("fields");
    if (belowXl) setSheet(true);
    requestAnimationFrame(() => requestAnimationFrame(() => nameRef.current?.focus()));
  };
  const duplicate = (id: string) => {
    const src = c.fields.find((f) => f.id === id);
    if (!src) return;
    let name = `${src.name}_copy`;
    let k = 2;
    while (c.fields.some((f) => f.name === name)) name = `${src.name}_copy${k++}`;
    const f = { ...src, id: nextFieldId(allIds()), name, unique: false, primary_key: undefined };
    insertAfter([f], id);
    setSelected(f.id);
  };
  const removeField = (id: string) => {
    if (isBreakId(id)) {
      const i = doc.rows.findIndex((r) => rowId(r) === id);
      setRows(doc.rows.filter((r) => rowId(r) !== id));
      const nx = doc.rows[i + 1] ?? doc.rows[i - 1];
      setSelected(nx ? rowId(nx) : null);
      setSheet(false);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field][aria-selected="true"]`)?.focus());
      return;
    }
    const fields = doc.rows.filter((r) => r.kind === "field");
    const pos = fields.findIndex((r) => r.kind === "field" && r.field.id === id);
    const f = c.fields.find((x) => x.id === id);
    setRows(doc.rows.filter((r) => !(r.kind === "field" && r.field.id === id)));
    const next = fields[pos + 1] ?? fields[pos - 1];
    setSelected(next && next.kind === "field" ? next.field.id : null);
    setSheet(false);
    if (f) toast.info(`Removed ${f.name || "field"}`, savedById.has(id) && rowCount ? `Its data in ${formatNumber(rowCount)} rows is dropped on apply.` : undefined, { label: "Undo", run: undo });
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field][aria-selected="true"]`)?.focus());
  };
  /* ---- bulk actions on the ticked fields ---- */
  const pickedFields = c.fields.filter((f) => picked.has(f.id));
  const multiOn = pickedFields.length > 0;
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const beginPick = (id: string) => setPicked(new Set([id]));
  const clearPicked = () => setPicked(new Set());
  const bulkEdit = (apply: (f: SchemaField) => SchemaField, done: string) => {
    setRows(doc.rows.map((r) => (r.kind === "field" && picked.has(r.field.id) ? { ...r, field: apply(r.field) } : r)));
    toast.success(done, undefined, { label: "Undo", run: undo });
  };
  const listable = pickedFields.filter((f) => isListable(f.type));
  const allRequired = multiOn && pickedFields.every((f) => f.required);
  const allUnique = multiOn && pickedFields.every((f) => f.unique);
  const allList = listable.length > 0 && listable.every((f) => f.list !== false);
  const bulkRequired = () => bulkEdit((f) => ({ ...f, required: !allRequired }), `${plural(pickedFields.length, "field")} ${allRequired ? "made optional" : "marked required"}`);
  const bulkUnique = () => bulkEdit((f) => ({ ...f, unique: !allUnique }), `${plural(pickedFields.length, "field")} ${allUnique ? "no longer unique" : "made unique"}`);
  const bulkList = () => bulkEdit((f) => (isListable(f.type) ? { ...f, list: !allList } : f), `${plural(listable.length, "field")} ${allList ? "hidden from" : "shown in"} the list${listable.length < pickedFields.length ? ` (${pickedFields.length - listable.length} cannot be columns)` : ""}`);
  const bulkDelete = () => {
    const ids = new Set(pickedFields.map((f) => f.id));
    const n = ids.size;
    setRows(doc.rows.filter((r) => !(r.kind === "field" && ids.has(r.field.id))));
    setAskDelete(false);
    clearPicked();
    setSelected(null);
    setSheet(false);
    toast.info(`Removed ${plural(n, "field")}`, "Nothing is dropped until you review and apply.", { label: "Undo", run: undo });
  };
  const restore = (f: SchemaField) => {
    setRows([...doc.rows, { kind: "field", field: f }]);
    setSelected(f.id);
  };
  const discard = () => {
    const back = saved ?? initial;
    reset({ file: back, rows: deriveRows(back.content.fields) });
    onDraft(saved ? null : back);
    setSelected(back.content.fields[0]?.id ?? null);
    toast.info("Changes discarded");
  };

  /* ---- keys ---- */
  const openReview = useCallback(() => {
    if (readOnly || !pending) return;
    setReview(true);
  }, [readOnly, pending]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const modal = document.querySelector("[aria-modal='true'],[role='dialog']");
      if (mod && e.key.toLowerCase() === "s") {
        if (modal) return;
        e.preventDefault();
        openReview();
        return;
      }
      if (modal || isEditableTarget(e.target)) return;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "n" && !readOnly) {
        e.preventDefault();
        addBlank();
      }
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [openReview, undo, redo, readOnly]);

  const jumpTo = (x: Issue) => {
    setProblemsOpen(false);
    if (x.area === "indexes") return setTab("indexes");
    setTab("fields");
    if (x.fieldId) {
      setSelected(x.fieldId);
      if (belowXl) setSheet(true);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field="${x.fieldId}"]`)?.scrollIntoView({ block: "nearest" }));
    }
  };

  const inspector = selectedBreak && !readOnly ? (
    <BreakInspector
      key={selectedBreak.key}
      brk={selectedBreak.brk}
      issues={issues.filter((x) => x.fieldId === selectedBreak.key)}
      onChange={(p) => patchBreak(selectedBreak.key, p)}
      onMove={(by) => moveRow(selectedBreak.key, by)}
      onRemove={() => removeField(selectedBreak.key)}
      onClose={belowXl ? () => setSheet(false) : () => setSelected(null)}
    />
  ) : field && !readOnly && (
    <Inspector
      key={field.id}
      field={field}
      saved={savedById.get(field.id)}
      file={file}
      files={all}
      issues={issues}
      optionUsage={usageOf(impact, field.id)}
      audited={audited}
      onChange={(p) => patchField(field.id, p)}
      onRemove={() => removeField(field.id)}
      onDuplicate={() => duplicate(field.id)}
      onClose={belowXl ? () => setSheet(false) : () => setSelected(null)}
      nameRef={nameRef}
    />
  );

  // The tables that have a Child table field for this one. A table made as standard, or as a child, stays what it was
  // once it exists in the database: its columns would have to change under live rows (pgdb refuses it).
  const usedBy = world.filter((x) => x.kind === "schemas" && x.name !== file.name && x.content.fields.some((f) => f.type === "TABLE" && f.target === file.name)).map((x) => x.name);
  const kindLocked = !isNew && !!saved?.applied;

  const relCount = c.fields.filter((f) => f.type === "REFERENCE" || f.type === "TABLE").length + world.filter((x) => x.kind === "schemas").reduce((n, x) => n + x.content.fields.filter((f) => f.target === file.name).length, 0);
  const ixCount = (c.index?.length ?? 0) + (c.unique_together?.length ?? 0);
  const ixIssues = issues.some((x) => x.area === "indexes" && x.level === "error");
  const layoutErrors = issues.some((x) => isBreakId(x.fieldId) && x.level === "error");

  /* The same pieces, arranged twice: the desktop page and the small-screen one. */
  const wide = !useBelowLg();
  const copyName = <button type="button" onClick={() => copyText(table).then(() => toast.success("Copied table name", table))} title="Copy table name" className="group flex items-center gap-1 rounded px-1 font-mono text-[12.5px] text-text-faint hover:bg-hover hover:text-text">
    {file.plugin}.{table}
    <Copy size={11} className="opacity-0 group-hover:opacity-100" />
  </button>;
  const badges = (
    <>
      {isPatch && <Badge tone="info"><Puzzle size={10} /> patch → {baseTable?.plugin ?? "?"}.{table}</Badge>}
      {c.child && <Badge tone="info"><Rows3 size={10} /> child</Badge>}
      {c.audit && <Badge tone="accent">audited</Badge>}
      {c.system && <Badge><Lock size={10} /> system</Badge>}
      {isNew ? <Badge tone="success" dot>new</Badge> : !saved?.applied ? <Badge tone="info" dot>not migrated</Badge> : null}
    </>
  );
  const undoRedo = !readOnly && !phone && (
    <>
      <IconButton label="Undo (⌘Z)" icon={<Undo2 size={15} />} disabled={!canUndo} onClick={undo} />
      <IconButton label="Redo (⇧⌘Z)" icon={<Redo2 size={15} />} disabled={!canRedo} onClick={redo} />
      <span className="mx-1 h-5 w-px bg-border" />
    </>
  );
  const problems = issues.length > 0 && (
    <button ref={problemsBtn} type="button" onClick={() => setProblemsOpen((v) => !v)} className={cn("flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-[12.5px] font-medium", errors.length ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}>
      {errors.length ? <AlertCircle size={13} /> : <AlertTriangle size={13} />} {plural(issues.length, "problem")}
    </button>
  );
  const tabsEl = <Tabs
    value={tab}
    onChange={setTab}
    items={[
      { value: "fields", label: "Fields", count: c.fields.length + patchFiles.reduce((n, p) => n + p.content.fields.length, 0) },
      ...(isPatch ? [] : [{ value: "patches" as Tab, label: "Patches", count: patchFiles.length }]),
      { value: "indexes", label: <span className="flex items-center gap-1.5">{phone ? "Indexes" : "Indexes & constraints"}{ixIssues && <AlertCircle size={12} className="text-danger" />}</span>, count: ixCount },
      { value: "relations", label: "Relations", count: relCount },
      { value: "layout" as Tab, label: <span className="flex items-center gap-1.5">Layout{layoutErrors && <AlertCircle size={12} className="text-danger" />}</span> },
      { value: "json", label: "JSON" },
    ]}
  />;
  const content = (
    <div className={cn("flex min-h-0 flex-1", wide && (tab === "fields" ? "gap-4" : "overflow-hidden rounded-xl border border-border bg-surface shadow-card"))}>
      {tab === "fields" && (
        <>
          <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", wide && CARD)}>
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
            <div className={cn("flex w-full flex-col gap-3 p-3", !wide && "mx-auto max-w-3xl sm:p-5")}>
              {baseTable && <BaseFields base={baseTable} onOpen={() => onOpenStem(baseTable.name)} />}
              {!readOnly && needsIdentifier(file) && <IdentifierAdvice key={`${file.plugin}/${file.kind}/${file.name}`} />}
              {c.fields.length === 0 && removed.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-strong px-6 py-10 text-center">
                  <Sparkles size={20} className="text-text-faint" />
                  <p className="text-[14px] font-medium">No fields yet</p>
                  <p className="max-w-sm text-[13px] text-text-muted">Use <span className="font-medium text-text">Add field</span> below to add the first one.</p>
                </div>
              ) : (
                <div onClick={(e) => { const t = e.target as HTMLElement; if (belowXl && !readOnly && !multiOn && t.closest("[data-field]") && !t.closest("button")) setSheet(true); }}>
                  <FieldList
                    rows={doc.rows}
                    onRows={(r) => setRows(r)}
                    selectedId={selected}
                    onSelect={setSelected}
                    statusOf={statusOf}
                    issues={issues}
                    removed={removed}
                    onRestore={restore}
                    onRemove={removeField}
                    onDuplicate={duplicate}
                    onEnter={() => { if (belowXl) setSheet(true); requestAnimationFrame(() => nameRef.current?.focus()); }}
                    readOnly={readOnly}
                    audited={audited}
                    multi={{ picked, on: multiOn, toggle: togglePick, begin: beginPick, clear: clearPicked }}
                  />
                </div>
              )}
              {!isPatch && patchFiles.length > 0 && <PatchedFields owner={file} patches={patchFiles} onEdit={(plugin) => { setOpenPatch(plugin); setTab("patches"); }} />}
              {!readOnly && c.fields.length > 0 && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[12px] text-text-faint max-sm:hidden">
                  <span><Kbd>N</Kbd> add</span><span><Kbd>↑</Kbd><Kbd>↓</Kbd> select</span><span><Kbd>⌥</Kbd><Kbd>↑↓</Kbd> move</span><span><Kbd>⌘</Kbd><Kbd>D</Kbd> duplicate</span><span><Kbd>⌫</Kbd> remove</span><span>drag to reorder</span>
                </p>
              )}
            </div>
          </div>
          {!readOnly && (
            <FieldDock
              card={wide}
              onAddField={addBlank}
              onAddBreak={addBreak}
              bulk={multiOn ? { count: pickedFields.length, total: c.fields.length, allRequired, allUnique, allList, noList: listable.length === 0, listSkipped: pickedFields.length - listable.length, onRequired: bulkRequired, onUnique: bulkUnique, onList: bulkList, onDelete: () => setAskDelete(true), onAll: () => setPicked(new Set(c.fields.map((f) => f.id))), onClear: clearPicked } : null}
            />
          )}
          </div>
          {!belowXl && (
            <aside className={cn("w-[380px] shrink-0", CARD)}>
              {inspector || <TableSummary file={file} rowCount={rowCount} isNew={isNew} applied={!!saved?.applied} readOnly={readOnly} />}
            </aside>
          )}
        </>
      )}
      {tab === "patches" && !isPatch && <div className="scrollbar-thin min-w-0 flex-1 overflow-y-auto"><PatchesPanel owner={file} patches={patchFiles} open={openPatch} onOpen={setOpenPatch} onEdit={(p) => onOpenFile(fileKey(p))} /></div>}
      {tab === "indexes" && <div className="scrollbar-thin min-w-0 flex-1 overflow-y-auto">{readOnly ? <ReadOnlyNote /> : <IndexesPanel file={file} fields={[...(baseTable?.content.fields ?? []), ...c.fields]} onChange={patchContent} issues={issues} />}</div>}
      {tab === "layout" && <div className="scrollbar-thin min-w-0 flex-1 overflow-y-auto"><LayoutPanel rows={doc.rows} issues={issues} onPick={(id) => { setTab("fields"); setSelected(id); requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-field="${id}"]`)?.scrollIntoView({ block: "nearest" })); }} /></div>}
      {tab === "relations" && <div className="min-w-0 flex-1"><RelationsPanel file={file} fields={c.fields} files={all} onOpen={onOpenStem} /></div>}
      {tab === "json" && <div className="scrollbar-thin min-w-0 flex-1 overflow-y-auto"><JsonPanel file={file} saved={saved} /></div>}
    </div>
  );

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      {wide ? (
        <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col gap-3 px-6 pb-5 pt-6 lg:px-8">
          {header(
            file.name,
            <>{copyName}{badges}</>,
            <>
              {undoRedo}
              {!isPatch && !readOnly && <Button ref={optsBtn} icon={<SlidersHorizontal size={14} />} onClick={() => setOptsOpen((v) => !v)} aria-label="Table options">Options</Button>}
              <Button icon={<Database size={14} />} disabled={!saved?.applied} onClick={onBrowse} title={saved?.applied ? undefined : "Apply it first"}>Data</Button>
              <IconButton ref={moreBtn} label="More" icon={<MoreVertical size={16} />} onClick={() => setMoreOpen((v) => !v)} className="border border-border-strong bg-surface shadow-card" />
              {!readOnly && <Button variant={destructive ? "danger" : "primary"} disabled={!pending} onClick={openReview} kbd="⌘S" icon={<ArrowRight size={14} />}>Review &amp; apply</Button>}
            </>,
          )}
          {readOnly && (
            <div className="flex items-center gap-3 rounded-lg bg-info-bg px-3 py-2 text-[13px] text-info">
              <Lock size={14} className="shrink-0" />
              <span className="flex-1"><strong>{file.name}</strong> is managed by {file.plugin}. Its schema is read-only here; change it in the plugin's source.</span>
            </div>
          )}
          <div className="flex items-center gap-3 border-b border-border">
            <div className="min-w-0 flex-1">{tabsEl}</div>
            {!readOnly && (
              <div className="flex shrink-0 items-center gap-2 text-[12.5px]">
                {!pending ? (
                  <span className="flex items-center gap-1.5 text-text-muted"><Check size={14} className="text-success" /> In sync<span className="-ml-0.5 hidden min-[1400px]:inline">with the database</span></span>
                ) : (
                  <>
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", isNew ? "bg-success" : dirty ? "bg-warning" : "bg-info")} />
                    <span className="whitespace-nowrap">
                      <span className="font-medium">{isNew ? "New file" : dirty ? plural(ops.length, "change") : !saved?.applied ? "Not migrated" : "Not applied yet"}</span>
                      {destructive > 0 && <span className="text-danger"> · {destructive} destructive</span>}
                      <span className="hidden text-text-faint min-[1400px]:inline"> · {isNew ? "not on disk yet" : dirty ? "draft saved in this browser" : "on disk, not in the database"}</span>
                    </span>
                  </>
                )}
                {problems}
                {dirty && !isNew && <Button size="xs" variant="ghost" icon={<RotateCcw size={13} />} onClick={discard}>Discard</Button>}
              </div>
            )}
          </div>
          {content}
        </div>
      ) : (
        <>
          {/* ---- header ---- */}
          <div className="border-b border-border bg-surface px-3 py-2.5 sm:px-4">
            {header(
              file.name,
              <>{copyName}{badges}</>,
              <>
                {undoRedo}
                {!isPatch && !readOnly && (
                  <Button ref={optsBtn} variant="ghost" icon={<SlidersHorizontal size={14} />} onClick={() => setOptsOpen((v) => !v)} aria-label="Table options">
                    <span className="max-md:hidden">Options</span>
                  </Button>
                )}
                {!phone && <Button variant="ghost" icon={<Database size={14} />} disabled={!saved?.applied} onClick={onBrowse} title={saved?.applied ? undefined : "Apply it first"}>Data</Button>}
                <IconButton ref={moreBtn} label="More" icon={<MoreVertical size={16} />} onClick={() => setMoreOpen((v) => !v)} />
              </>,
            )}
          </div>

          {readOnly && (
            <div className="flex items-center gap-3 border-b border-border bg-info-bg px-4 py-2 text-[13px] text-info">
              <Lock size={14} className="shrink-0" />
              <span className="flex-1"><strong>{file.name}</strong> is managed by {file.plugin}. Its schema is read-only here; change it in the plugin's source.</span>
            </div>
          )}

          {/* ---- tabs ---- */}
          <div ref={sideWheel} className="scrollbar-none overflow-x-auto border-b border-border bg-surface px-3 sm:px-4">
            {tabsEl}
          </div>

          {content}

          {/* ---- changes bar ---- */}
          {!readOnly && (
            <div className={cn("flex items-center gap-2 border-t px-3 py-2 sm:px-4", pending ? "border-border-strong bg-surface-raised" : "border-border bg-surface")}>
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
                {!pending ? (
                  <span className="flex items-center gap-1.5 text-text-muted"><Check size={14} className="text-success" /> In sync with the database</span>
                ) : (
                  <>
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", isNew ? "bg-success" : dirty ? "bg-warning" : "bg-info")} />
                    <span className="truncate">
                      <span className="font-medium">{isNew ? "New file" : dirty ? plural(ops.length, "change") : !saved?.applied ? "Not migrated" : "Not applied yet"}</span>
                      {destructive > 0 && <span className="text-danger max-sm:hidden"> · {destructive} destructive</span>}
                      {!phone && <span className="text-text-faint"> · {isNew ? "not on disk yet" : dirty ? "draft saved in this browser" : "on disk, not in the database"}</span>}
                    </span>
                  </>
                )}
                {problems}
              </div>
              {dirty && !isNew && <Button variant="ghost" icon={<RotateCcw size={13} />} onClick={discard}><span className="max-sm:hidden">Discard</span></Button>}
              <Button variant={destructive ? "danger" : "primary"} disabled={!pending} onClick={openReview} kbd={phone ? undefined : "⌘S"} icon={<ArrowRight size={14} />}>
                Review<span className="-ml-1 max-sm:hidden">&nbsp;&amp; apply</span>
              </Button>
            </div>
          )}
        </>
      )}

      {/* ---- overlays ---- */}
      {askDelete && (
        <Confirm title={`Delete ${plural(pickedFields.length, "field")}?`} icon={<Trash2 size={16} />} confirm={`Delete ${plural(pickedFields.length, "field")}`} danger onConfirm={bulkDelete} onClose={() => setAskDelete(false)}>
          <p>Are you sure you want to delete the {plural(pickedFields.length, "field")} you selected?</p>
          <ul className="max-h-32 overflow-y-auto rounded-lg bg-sunken px-3 py-2 font-mono text-[12.5px] text-text">
            {pickedFields.map((f) => <li key={f.id}>{f.name || "unnamed"}</li>)}
          </ul>
          <p>This is staged as a change, with Undo. Nothing is dropped until you review and apply{pickedFields.some((f) => savedById.has(f.id)) && rowCount ? `; then their data in ${formatNumber(rowCount)} rows goes with them` : ""}.</p>
        </Confirm>
      )}
      {belowXl && sheet && field && !readOnly && <Sheet label={`Field ${field.name}`} onClose={() => setSheet(false)} width={440}>{inspector}</Sheet>}
      <Popover anchor={problemsBtn.current} open={problemsOpen} onClose={() => setProblemsOpen(false)} width={360} title="Problems" placement="top-start" className="p-1">
        {issues.map((x, i) => (
          <button key={i} type="button" onClick={() => jumpTo(x)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover max-sm:py-2.5">
            {x.level === "error" ? <AlertCircle size={14} className="mt-0.5 shrink-0 text-danger" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />}
            <span className="flex-1">{x.message}</span>
            {(x.fieldId || x.area === "indexes") && <CornerDownLeft size={12} className="mt-1 shrink-0 text-text-faint" />}
          </button>
        ))}
      </Popover>
      <Popover anchor={optsBtn.current} open={optsOpen} onClose={() => setOptsOpen(false)} width={320} title="Table options" placement="bottom-end" className="p-3">
        {/* the phone sheet ignores the pop-up's padding: its own, there */}
        <div className="flex flex-col gap-3 max-sm:px-4 max-sm:pb-4">
          <label className="flex items-start justify-between gap-3 text-[13px]">
            <span><span className="font-medium">Audit trail</span><span className="block text-[12.5px] text-text-faint">Records who changed what, with before and after values. Shows in the row's History tab.</span></span>
            <Switch checked={!!c.audit} onChange={(v) => patchContent({ audit: v })} label="Audit trail" />
          </label>
          {!c.system && <label className="flex items-start justify-between gap-3 text-[13px]">
            <span>
              <span className="font-medium">Child table</span>
              <span className="block text-[12.5px] text-text-faint">
                {kindLocked
                  ? c.child ? "This table was created as a child table, so it stays one." : "This table was created as a standard table, so it stays one. To use rows as a child table, make a new one."
                  : "Rows live inside a parent's Child table field and have no list of their own. Several tables can use the same child table."}
              </span>
              {c.child && usedBy.length > 0 && <span className="mt-1 block text-[12.5px] text-text-muted">Used by <span className="font-medium">{usedBy.join(", ")}</span></span>}
              {c.child && usedBy.length === 0 && <span className="mt-1 block text-[12.5px] text-text-muted">No table uses it yet. In a table, add a Child table field that points at this one.</span>}
            </span>
            <Switch checked={!!c.child} onChange={(v) => patchContent({ child: v })} label="Child table" disabled={kindLocked} />
          </label>}
          {c.system && <p className="flex items-center gap-1.5 rounded-md bg-sunken px-2 py-1.5 text-[12.5px] text-text-muted"><Lock size={12} /> System table — declares its own primary key.</p>}
        </div>
      </Popover>
      <Popover anchor={moreBtn.current} open={moreOpen} onClose={() => setMoreOpen(false)} width={240} placement="bottom-end" className="p-1">
        {phone && <MenuItem icon={<FilePlus2 size={14} />} onSelect={() => { setMoreOpen(false); onNew(); }}>New</MenuItem>}
        {phone && <MenuItem icon={<Database size={14} />} disabled={!saved?.applied} onSelect={() => { setMoreOpen(false); onBrowse(); }}>Browse data</MenuItem>}
        {phone && !readOnly && <MenuItem icon={<Undo2 size={14} />} disabled={!canUndo} onSelect={undo}>Undo</MenuItem>}
        {phone && !readOnly && <MenuItem icon={<Redo2 size={14} />} disabled={!canRedo} onSelect={redo}>Redo</MenuItem>}
        {phone && <MenuSep />}
        <MenuItem icon={<Copy size={14} />} onSelect={() => { setMoreOpen(false); copyText(JSON.stringify(toDisk(file), null, 2)).then(() => toast.success("Copied JSON", `${file.plugin}/${file.kind}/${file.name}.json`)); }}>Copy JSON</MenuItem>
        <MenuItem icon={<FileCode2 size={14} />} onSelect={() => { setMoreOpen(false); setTab("json"); }}>View file</MenuItem>
        {!readOnly && (
          <>
            <MenuSep />
            <MenuItem icon={<Pencil size={14} />} disabled={isPatch} hint={isPatch ? "follows its table" : undefined} onSelect={() => { setMoreOpen(false); onRequest("rename"); }}>Rename…</MenuItem>
            <MenuItem icon={<Trash2 size={14} />} danger onSelect={() => { setMoreOpen(false); onRequest("delete"); }}>{isNew ? "Discard draft" : `Delete ${isPatch ? "patch" : "schema"}…`}</MenuItem>
          </>
        )}
      </Popover>
      {review && (
        <ReviewDialog
          file={file}
          saved={saved}
          issues={issues}
          onClose={() => setReview(false)}
          onApplied={() => {
            onApplied(file);
            reset({ file: { ...file, applied: true }, rows: doc.rows });
            first.current = true;
            toast.success(`${file.name} saved`, ops.some((o) => o.kind !== "metadata") ? `${plural(ops.filter((o) => o.kind !== "metadata").length, "change")} applied to ${table}.` : undefined);
          }}
          onBrowse={() => { setReview(false); onBrowse(); }}
        />
      )}
    </section>
  );
}

/* ================= pieces ================= */

/** Shown above the field list until the table has a field that is both Required and Unique. Closing it hides it
 *  only for this visit: it is not remembered, so it is back the next time the table is opened in the editor. */
function IdentifierAdvice() {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <div role="note" className="flex items-start gap-3 rounded-xl border border-warning/60 bg-warning-bg py-3 pl-4 pr-2 text-warning max-sm:pl-3.5">
      <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[13.5px] leading-snug text-text max-sm:text-[14px]">
        <strong className="font-semibold text-warning">Warning:</strong> If required, define a custom Primary Key for this table. The selected field must uniquely identify each row and must not contain duplicate values.
      </p>
      <IconButton label="Dismiss warning" icon={<X size={15} />} onClick={() => setOpen(false)} className="-my-1 shrink-0 text-warning" />
    </div>
  );
}

function BaseFields({ base, onOpen }: { base: SchemaFile; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-border bg-sunken/60">
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-2 text-left text-[13px]">
          <ChevronDown size={14} className={cn("shrink-0 text-text-faint transition-transform", !open && "-rotate-90")} />
          <span className="truncate"><span className="font-medium">{base.content.fields.length} fields</span> <span className="text-text-faint">from {base.plugin}/{base.name} — read-only here</span></span>
        </button>
        <Button size="xs" variant="ghost" onClick={onOpen}>Open</Button>
      </div>
      {open && (
        <ul className="grid gap-x-4 border-t border-border px-3 py-2 sm:grid-cols-2">
          {base.content.fields.map((f) => (
            <li key={f.id} className="flex items-center gap-2 py-1 text-[12.5px] text-text-muted">
              <TypeTile type={f.type} size="sm" />
              <span className="truncate font-mono">{f.name}</span>
              <span className="ml-auto truncate text-text-faint">{typeSummary(f)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TableSummary({ file, rowCount, isNew, applied, readOnly }: { file: SchemaFile; rowCount: number | null; isNew: boolean; applied: boolean; readOnly: boolean }) {
  const fs = file.content.fields;
  const stats: [string, number | string][] = [
    ["Rows", isNew || !applied || rowCount === null ? "—" : formatNumber(rowCount)],
    ["Fields", fs.length],
    ["Required", fs.filter((f) => f.required).length],
    ["Unique", fs.filter((f) => f.unique).length],
    ["Links", fs.filter((f) => f.type === "REFERENCE" || f.type === "TABLE").length],
    ["Hidden", fs.filter((f) => f.list === false && isListable(f.type)).length],
  ];
  return (
    <div className="scrollbar-thin flex h-full flex-col gap-5 overflow-y-auto p-5">
      <div>
        <p className="text-[14px] font-semibold">{readOnly ? "Read-only schema" : "Select a field to edit it"}</p>
        <p className="mt-1 text-[13px] text-text-muted">{readOnly ? "You can inspect every field, its indexes and relations." : "Its name, type, rules and where it shows up — with what each change does to the rows already there."}</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {stats.map(([l, n]) => (
          <div key={l} className="rounded-lg border border-border px-2.5 py-2">
            <p className="text-[12px] text-text-faint">{l}</p>
            <p className="text-[18px] font-semibold tnum">{n}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReadOnlyNote() {
  return <p className="m-6 flex items-center gap-2 rounded-lg bg-sunken px-3 py-3 text-[13px] text-text-muted"><Lock size={14} /> Indexes on system tables are managed by their plugin.</p>;
}

/* ================= rename / delete ================= */

function RenameDialog({ file, saved, dirty, world, onClose, onRename }: { file: SchemaFile; saved: SchemaFile | null; dirty: boolean; world: SchemaFile[]; onClose: () => void; onRename: (to: string) => Promise<void> }) {
  const [v, setV] = useState(file.name);
  const [busy, setBusy] = useState(false);
  const system = !!file.content.system;
  const to = finalTableName(v, system);
  const same = to === tableName(file);
  const taken = !same && world.some((f) => f.kind === "schemas" && (f.name === to || tableName(f) === to));
  const error = tableNameError(to) ?? (taken ? `${to} already exists.` : null);
  // The server refuses a rename while anything still points at the table; a patch is filed under its table's name, so it would be left behind.
  const refs = world.filter((f) => f.name !== file.name || f.kind === "patches").flatMap((f) => f.content.fields.filter((x) => x.target === file.name).map((x) => `${f.name}.${x.name}`));
  const patches = world.filter((f) => f.kind === "patches" && f.name === file.name);
  const unmigrated = !!saved && !saved.applied;
  const blocker = dirty ? "Apply or discard your unsaved changes first, so the rename is its own migration."
    : unmigrated ? "This table isn't migrated yet. Apply it first, or delete the file and create it again under the new name."
    : refs.length ? "Change the fields that point at it first."
    : patches.length ? "Delete or move the patches on it first: a patch is filed under its table's name."
    : null;
  const ok = !!to && !same && !error && !blocker && !busy;
  const submit = async () => {
    if (!ok) return;
    setBusy(true);
    await onRename(to);
    setBusy(false);
  };
  return (
    <Dialog title={`Rename ${file.name}`} icon={<Pencil size={16} />} onClose={onClose} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => void submit()}>Rename</Button></>}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {blocker && <p className="rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">{blocker}</p>}
        <Field label="New name" htmlFor="rn" error={error} hint="Small letters, digits and _ only.">
          <Input id="rn" autoFocus value={v} onChange={(e) => setV(typedTableName(e.target.value, system))} onFocus={(e) => e.target.select()} invalid={!!error} autoCapitalize="none" autoComplete="off" spellCheck={false} />
        </Field>
        {refs.length > 0 && <p className="text-[12.5px] text-text-muted">Still pointing at it: {refs.map((r) => <code key={r} className="mx-0.5 rounded bg-active px-1 font-mono">{r}</code>)}</p>}
        {to && !same && !error && !blocker && (
          <p className="rounded-lg bg-sunken px-3 py-2.5 font-mono text-[12.5px] text-text-muted">{tableName(file)} <ArrowRight size={11} className="inline" /> {to}<span className="font-sans"> · the rows move with it</span></p>
        )}
      </form>
    </Dialog>
  );
}

function DeleteFileDialog({ file, saved, world, onClose, onDelete }: { file: SchemaFile; saved: SchemaFile | null; world: SchemaFile[]; onClose: () => void; onDelete: () => Promise<void> }) {
  const table = tableName(file);
  const [busy, setBusy] = useState(false);
  const isPatch = file.kind === "patches";
  const refs = isPatch ? [] : world.filter((f) => f.name !== file.name).flatMap((f) => f.content.fields.filter((x) => x.target === file.name).map((x) => `${f.name}.${x.name}`));
  const go = async () => {
    setBusy(true);
    await onDelete();
    setBusy(false);
  };
  if (!saved) {
    return (
      <Dialog title="Discard this draft?" icon={<Trash2 size={16} />} onClose={onClose} size="sm" footer={<><Button variant="ghost" onClick={onClose}>Keep it</Button><Button variant="danger" onClick={() => void go()}>Discard</Button></>}>
        <p className="text-[13px] text-text-muted">{file.name} was never written to disk, so nothing else changes.</p>
      </Dialog>
    );
  }
  const blocked = refs.length > 0;
  return (
    <Dialog title={`Delete ${isPatch ? `${file.plugin}'s patch for ${file.name}` : file.name}?`} icon={<Trash2 size={16} className="text-danger" />} onClose={onClose} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={blocked || busy} onClick={() => void go()}>Delete the file</Button></>}>
      <div className="flex flex-col gap-3 text-[13px]">
        {blocked ? (
          <p className="rounded-lg bg-danger-bg px-3 py-2 text-danger">Still referenced by {refs.map((r) => <code key={r} className="mx-0.5 font-mono">{r}</code>)}. Remove those fields first.</p>
        ) : (
          <>
            <p className="text-text-muted">Removes <span className="font-mono">{file.plugin}/{file.kind}/{file.name}.json</span> from the plugin.</p>
            {saved.applied && (
              <p className="rounded-lg bg-sunken px-3 py-2 text-text-muted">
                {isPatch ? <>The columns it added to <span className="font-mono">{table}</span> stay in the database</> : <><span className="font-mono">{table}</span> and its rows stay in the database</>} until you drop them with <span className="font-mono">arc pgdb migrate --allow-drops</span> (the rows are copied to Trash first).
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
