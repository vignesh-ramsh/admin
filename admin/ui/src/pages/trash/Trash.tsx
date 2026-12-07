import { useMemo, useState } from "react";
import { AlertTriangle, ArchiveRestore, Clock, ExternalLink, Rows3, Table2, Trash2 } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { formatDateTime, plainValue, plural } from "../../lib/format";
import { NOW } from "../../lib/format";
import { tableOf, type Row } from "../../data/db";
import { TRASH_DAYS, trashStore, untrash, type TrashRec } from "../../data/admin";
import { useWorkspace } from "../../data/workspace";
import { getRows, schemaByStem, setRows, useMockTables as useTables, type MockTableInfo as TableInfo } from "../../data/mock";
import { subtitleField, titleField } from "../data/model";
import { CellView } from "../data/cells";
import { usePageCrumb } from "../../shell/crumbs";
import { Button, IconButton } from "../../ui/Button";
import { Checkbox, SearchInput } from "../../ui/Inputs";
import { Sheet } from "../../ui/Dialog";
import { Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { useToast } from "../../ui/Toast";
import { BulkBar, Confirm, EmptyState, FilterPills, PageFrame, SheetFrame, Toolbar, rel } from "../kit";

const DAY = 86400000;
const purgeIn = (t: TrashRec) => Math.max(0, Math.ceil((new Date(t.deleted_at).getTime() + TRASH_DAYS * DAY - NOW.getTime()) / DAY));
function bucket(iso: string) {
  const d = (NOW.getTime() - new Date(iso).getTime()) / DAY;
  return d < 1 && new Date(iso).getUTCDate() === NOW.getUTCDate() ? "Today" : d < 2 ? "Yesterday" : d < 7 ? "Earlier this week" : d < 21 ? "Last few weeks" : "Purging soon";
}

/** Why a restore would fail, checked against the table as it is now. */
export function restoreProblems(t: TrashRec, info: TableInfo | undefined, trash: TrashRec[]): { kind: "unique" | "ref"; message: string; rowId?: string; table?: string; trashId?: string }[] {
  if (!info) return [{ kind: "ref", message: `The ${t.table} table no longer exists.` }];
  const live = getRows(t.table);
  const out: ReturnType<typeof restoreProblems> = [];
  for (const f of info.fields) {
    const v = t.row[f.name];
    if (v === null || v === undefined || v === "") continue;
    if (f.unique) {
      const hit = live.find((r) => r[f.name] === v);
      if (hit) out.push({ kind: "unique", message: `${f.name} “${String(v)}” is now used by another row.`, rowId: hit.id, table: t.table });
    }
    if (f.type === "REFERENCE" && f.target) {
      const target = schemaByStem(f.target);
      if (!target) continue;
      const tt = tableOf(target);
      if (!getRows(tt).some((r) => r.id === v)) {
        const inTrash = trash.find((x) => x.table === tt && x.row.id === v);
        out.push({ kind: "ref", message: inTrash ? `${f.name} points to a ${tt} row that's also in the trash.` : `${f.name} points to a ${tt} row that no longer exists.`, trashId: inTrash?.id });
      }
    }
  }
  return out;
}

export function TrashPage() {
  usePageCrumb(null, []);
  const toast = useToast();
  const trash = trashStore.use();
  const tables = useTables();
  const { openTable } = useWorkspace();
  const [table, setTable] = useState("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | { ids: string[]; empty?: boolean }>(null);
  const info = (t: string) => tables.find((x) => x.table === t);
  const label = (t: TrashRec) => {
    const i = info(t.table);
    const tf = i && titleField(i);
    const sf = i && subtitleField(i);
    return { title: tf ? plainValue(tf, t.row[tf.name]) || t.row.id.slice(0, 8) : t.row.id.slice(0, 8), sub: sf && sf !== tf ? plainValue(sf, t.row[sf.name]) : "" };
  };

  const counts = useMemo(() => { const m = new Map<string, number>(); for (const t of trash) m.set(t.table, (m.get(t.table) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [trash]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return trash.filter((t) => (table === "all" || t.table === table) && (!s || `${t.table} ${t.deleted_by} ${Object.values(t.row).join(" ")}`.toLowerCase().includes(s))).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  }, [trash, table, q]);
  const groups = useMemo(() => { const m = new Map<string, TrashRec[]>(); for (const t of rows) { const b = bucket(t.deleted_at); if (!m.has(b)) m.set(b, []); m.get(b)!.push(t); } return [...m.entries()]; }, [rows]);

  const restore = (ids: string[]) => {
    // Restore in dependency order: a parent coming back in the same batch
    // lets its children's references resolve on the next pass.
    let pending = trash.filter((t) => ids.includes(t.id));
    const ok: TrashRec[] = [];
    for (let progress = true; progress; ) {
      progress = false;
      for (const t of pending.slice()) {
        if (restoreProblems(t, info(t.table), trash).length) continue;
        setRows(t.table, [{ ...t.row, __flash: true } as Row, ...getRows(t.table)]);
        ok.push(t);
        pending = pending.filter((x) => x !== t);
        progress = true;
      }
    }
    const blocked = pending;
    untrash(ok.map((t) => t.id));
    setSelected(new Set());
    setOpen(null);
    if (ok.length === 1 && !blocked.length) toast.success(`${label(ok[0]).title} restored`, `Back in ${ok[0].table}.`, { label: "Open row", run: () => openTable(ok[0].table, ok[0].row.id) });
    else if (ok.length) toast.success(`${plural(ok.length, "row")} restored`, blocked.length ? `${blocked.length} skipped — open them to see why.` : undefined);
    else toast.error("Nothing restored", "Open the row to see what's in the way.");
  };
  const purge = (ids: string[]) => {
    untrash(ids);
    setSelected(new Set());
    setOpen(null);
    setConfirm(null);
    toast.success(`${plural(ids.length, "row")} deleted forever`);
  };

  const openRec = trash.find((t) => t.id === open);
  return (
    <PageFrame
      title="Trash"
      description={<>Rows deleted from any table stay here for {TRASH_DAYS} days, then <span className="font-mono text-[12.5px]">admin.purge_trash</span> removes them for good.</>}
      actions={<Button variant="danger-ghost" icon={<Trash2 size={14} />} disabled={!rows.length} onClick={() => setConfirm({ ids: rows.map((r) => r.id), empty: true })}>{table === "all" ? "Empty trash" : `Empty ${table}`}</Button>}
      width="max-w-5xl"
    >
      <Toolbar right={plural(rows.length, "row")}>
        <SearchInput value={q} onChange={setQ} placeholder="Search deleted values…" className="w-full sm:w-64" />
        <FilterPills label="Table" value={table} onChange={setTable} items={[{ value: "all", label: "All tables", count: trash.length }, ...counts.map(([t, n]) => ({ value: t, label: <span className="font-mono text-[12.5px]">{t}</span>, count: n }))]} />
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState icon={<Trash2 size={20} />} title={trash.length ? "Nothing matches" : "Trash is empty"}>{trash.length ? "Try another table or search." : "Deleted rows land here, restorable for 30 days."}</EmptyState>
      ) : groups.map(([g, items]) => {
        const all = items.every((t) => selected.has(t.id));
        return (
          <section key={g} className="flex flex-col gap-2">
            <div className="flex items-center gap-2.5 px-1">
              <Checkbox checked={all} indeterminate={!all && items.some((t) => selected.has(t.id))} onChange={() => setSelected((s) => { const n = new Set(s); items.forEach((t) => (all ? n.delete(t.id) : n.add(t.id))); return n; })} label={`Select ${g}`} />
              <h2 className="text-[13px] font-semibold">{g}</h2>
              <span className="text-[12.5px] text-text-faint">{items.length}</span>
            </div>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface shadow-card">
              {items.map((t) => {
                const l = label(t);
                const days = purgeIn(t);
                const probs = restoreProblems(t, info(t.table), trash);
                return (
                  <li key={t.id} className={cn("flex items-center gap-3 px-3.5 py-2.5", selected.has(t.id) && "bg-selected/60")}>
                    <Checkbox checked={selected.has(t.id)} onChange={() => setSelected((s) => { const n = new Set(s); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); return n; })} label={`Select ${l.title}`} />
                    <button type="button" onClick={() => setOpen(t.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunken text-text-faint">{info(t.table)?.child ? <Rows3 size={15} /> : <Table2 size={15} />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2"><span className="truncate text-[13.5px] font-medium">{l.title}</span><span className="shrink-0 font-mono text-[12px] text-text-faint">{t.table}</span></span>
                        <span className="block truncate text-[12.5px] text-text-faint">{l.sub ? `${l.sub} · ` : ""}deleted by {t.deleted_by} {rel(t.deleted_at)}</span>
                      </span>
                      {probs.length > 0 && <span title={probs[0].message} className="shrink-0 text-warning"><AlertTriangle size={14} /></span>}
                      <span className={cn("hidden shrink-0 items-center gap-1 text-[12px] sm:flex", days <= 3 ? "font-medium text-danger" : "text-text-faint")} title={`Purged ${formatDateTime(new Date(new Date(t.deleted_at).getTime() + TRASH_DAYS * DAY).toISOString())}`}><Clock size={12} />{days === 0 ? "today" : `${days}d left`}</span>
                    </button>
                    <Button size="xs" variant="secondary" icon={<ArchiveRestore size={13} />} disabled={probs.length > 0} title={probs[0]?.message} onClick={() => restore([t.id])}><span className="max-sm:hidden">Restore</span></Button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="xs" variant="ghost" icon={<ArchiveRestore size={13} />} onClick={() => restore([...selected])}>Restore</Button>
        <Button size="xs" variant="danger-ghost" icon={<Trash2 size={13} />} onClick={() => setConfirm({ ids: [...selected] })}>Delete forever</Button>
      </BulkBar>
      {openRec && (
        <Sheet label="Deleted row" onClose={() => setOpen(null)} width={540}>
          <TrashSheet key={openRec.id} t={openRec} info={info(openRec.table)} title={label(openRec).title} onClose={() => setOpen(null)} onRestore={(also = []) => restore([...also, openRec.id])} onPurge={() => setConfirm({ ids: [openRec.id] })} />
        </Sheet>
      )}
      {confirm && (
        <Confirm title={confirm.empty ? `Delete all ${plural(confirm.ids.length, "row")} forever?` : `Delete ${plural(confirm.ids.length, "row")} forever?`} icon={<Trash2 size={16} className="text-danger" />} confirm="Delete forever" danger typeToConfirm={confirm.ids.length >= 5 ? "delete" : undefined} onConfirm={() => purge(confirm.ids)} onClose={() => setConfirm(null)}>
          <p>They can't be restored afterwards. Audit history for these rows is kept.</p>
        </Confirm>
      )}
    </PageFrame>
  );
}

function TrashSheet({ t, info, title, onClose, onRestore, onPurge }: { t: TrashRec; info: TableInfo | undefined; title: string; onClose: () => void; onRestore: (also?: string[]) => void; onPurge: () => void }) {
  const { openTable } = useWorkspace();
  const trash = trashStore.use();
  const [tab, setTab] = useState<"fields" | "json">("fields");
  const probs = restoreProblems(t, info, trash);
  const fields: SchemaField[] = (info?.fields ?? []).filter((f) => f.type !== "TABLE");
  const { __flash: _f, ...clean } = t.row as Row & { __flash?: boolean };
  void _f;
  return (
    <SheetFrame
      title={title}
      subtitle={<><span className="font-mono">{t.table}</span> · deleted by {t.deleted_by} {rel(t.deleted_at)} · {purgeIn(t)} days left</>}
      onClose={onClose}
      tabs={<Tabs value={tab} onChange={setTab} items={[{ value: "fields", label: "Fields" }, { value: "json", label: "JSON" }]} />}
      footer={<><Button variant="danger-ghost" icon={<Trash2 size={14} />} onClick={onPurge}>Delete forever</Button><span className="flex-1" /><Button variant="primary" icon={<ArchiveRestore size={14} />} disabled={probs.length > 0} onClick={() => onRestore()}>Restore</Button></>}
    >
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {probs.map((p, i) => (
          <div key={i} className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px]", p.kind === "unique" ? "bg-danger-bg text-danger" : "bg-warning-bg text-warning")}>
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="flex-1">{p.message}{p.kind === "unique" && " Change or delete that row, then restore this one."}</span>
            {p.rowId && <IconButton size="xs" label="Open that row" icon={<ExternalLink size={13} />} onClick={() => openTable(p.table!, p.rowId)} />}
            {p.trashId && <Button size="xs" variant="secondary" icon={<ArchiveRestore size={12} />} onClick={() => onRestore([p.trashId!])}>Restore both</Button>}
          </div>
        ))}
        {tab === "fields" ? (
          <dl className="grid grid-cols-[minmax(110px,auto)_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-[13px]">
            {fields.map((f) => (
              <div key={f.name} className="contents">
                <dt className="truncate font-mono text-[12.5px] text-text-faint">{f.name}</dt>
                <dd className="min-w-0"><CellView field={f} row={t.row} /></dd>
              </div>
            ))}
          </dl>
        ) : <CodeBlock code={JSON.stringify(clean, null, 2)} />}
      </div>
    </SheetFrame>
  );
}
