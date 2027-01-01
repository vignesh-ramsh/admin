import { useState } from "react";
import { AlertTriangle, ArrowRight, Download, FileSpreadsheet, Pencil, Save, Trash2, Upload } from "lucide-react";
import type { ImportPreview, SchemaField } from "@/api/types";
import { dataJobs } from "@/api/endpoints";
import { uploadFile } from "@/api/upload";
import { cn } from "../../lib/cn";
import { formatNumber, plural } from "../../lib/format";
import { typeMeta } from "../../lib/fieldTypes";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field, Input, Select } from "../../ui/Inputs";
import { Segmented } from "../../ui/Tabs";
import { MatchingOption } from "../kit";
import { coerce, FieldControl, validateValue } from "./cells";
import { useToast } from "../../ui/Toast";
import type { TableInfo } from "../../data/tables";
import { actionError } from "@/api/errors";

export type ExportScope = "view" | "selected" | "all";

export function ExportDialog({ table, matching, matchingCapped, selected, visibleCols, allCols, busy, onClose, onStart }: { table: string; matching: number | null; matchingCapped: boolean; selected: number; visibleCols: number; allCols: number; busy: boolean; onClose: () => void; onStart: (o: { format: "csv" | "xlsx"; scope: ExportScope; allColumns: boolean }) => void }) {
  const [format, setFormat] = useState<"csv" | "xlsx">("csv");
  const [scope, setScope] = useState<ExportScope>(selected ? "selected" : "view");
  const [cols, setCols] = useState<"visible" | "all">("visible");
  const matchingLabel = matching === null ? null : `${formatNumber(matching)}${matchingCapped ? "+" : ""}`;
  return (
    <Dialog
      title={`Export ${table}`}
      description="The file has the rows in the order they have here. It downloads when it's ready, and stays under Import / Export."
      icon={<Download size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Download size={14} />} disabled={busy} onClick={() => onStart({ format, scope, allColumns: cols === "all" })}>Start export</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Format">
          <Segmented label="Format" value={format} onChange={setFormat} items={[{ value: "csv", label: "CSV" }, { value: "xlsx", label: "Excel (.xlsx)" }]} />
        </Field>
        <Field label="Rows">
          <div className="flex flex-col gap-1.5">
            {([["view", "Rows in this view", matchingLabel], ["selected", "Selected rows", selected ? formatNumber(selected) : null], ["all", "Every row in the table", null]] as const).map(([v, l, n]) => (
              <label key={v} className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px]", scope === v ? "border-accent-500 bg-selected" : "border-border hover:bg-hover", v === "selected" && !selected && "pointer-events-none opacity-40")}>
                <input type="radio" name="scope" checked={scope === v} onChange={() => setScope(v)} className="accent-[var(--accent-action)]" />
                <span className="flex-1">{l}</span>
                {n !== null && <span className="text-text-faint tnum">{n}</span>}
              </label>
            ))}
          </div>
        </Field>
        <Field label="Columns">
          <Segmented label="Columns" value={cols} onChange={setCols} items={[{ value: "visible", label: `Visible (${visibleCols})` }, { value: "all", label: `All (${allCols})` }]} />
        </Field>
      </div>
    </Dialog>
  );
}

/* ---------- import: upload → map → start ----------
   The file goes to filer, the server reads its header, and start_import queues
   a job. Validation and the commit happen server-side, on the job's review
   step (Import / Export), so nothing is parsed or checked in the browser. */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export function ImportDialog({ table, fields, onClose, onStarted }: { table: TableInfo; fields: SchemaField[]; onClose: () => void; onStarted: (job: { id: string }) => void }) {
  const toast = useToast();
  const [step, setStep] = useState<"upload" | "map">("upload");
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState("");
  const [fileId, setFileId] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"insert" | "update" | "upsert">("upsert");
  const [matchOn, setMatchOn] = useState<string[]>([]);
  const [atomic, setAtomic] = useState(false);
  const cols = fields.filter((f) => f.type !== "TABLE" && f.type !== "FILE" && f.type !== "MULTIFILE");
  const keyFields = cols.filter((f) => f.unique || f.primary_key);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const uploaded = await uploadFile(file, { private: true });
      const p = await dataJobs.previewImport(uploaded.file_id);
      const m: Record<string, string> = {};
      for (const h of p.columns) m[h] = (cols.find((f) => norm(f.name) === norm(h)) ?? cols.find((f) => norm(h).includes(norm(f.name)) || norm(f.name).includes(norm(h))))?.name ?? "";
      setFileName(file.name);
      setFileId(uploaded.file_id);
      setPreview(p);
      setMapping(m);
      setMatchOn(keyFields.filter((f) => Object.values(m).includes(f.name)).slice(0, 1).map((f) => f.name));
      setStep("map");
    } catch (e) {
      toast.error("Could not read the file", actionError(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    try {
      const job = await dataJobs.startImport({
        table: table.table,
        file: fileId,
        column_mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)),
        on_error: atomic ? "abort" : "skip",
        import_type: mode,
        match_on: mode === "insert" ? null : matchOn,
      });
      onStarted(job);
    } catch (e) {
      toast.error("Could not start the import", actionError(e));
      setBusy(false);
    }
  };

  const header = preview?.columns ?? [];
  const mapped = Object.values(mapping).filter(Boolean);
  const missingRequired = cols.filter((f) => f.required && !mapped.includes(f.name));
  const needsKey = mode !== "insert" && matchOn.length === 0;

  return (
    <Dialog
      title={`Import into ${table.table}`}
      description={step === "upload" ? "CSV or Excel. Columns are matched to fields by name; you can change any match." : `${fileName}${preview?.row_count_hint != null ? ` · about ${plural(preview.row_count_hint, "row")}` : ""} · ${header.length} columns`}
      icon={<Upload size={16} />}
      onClose={onClose}
      size="lg"
      footer={
        step === "map" ? (
          <>
            <Button variant="ghost" onClick={() => setStep("upload")}>Back</Button>
            <Button variant="primary" disabled={busy || !mapped.length || needsKey} onClick={start} icon={<ArrowRight size={14} />}>Start import</Button>
          </>
        ) : undefined
      }
    >
      {step === "upload" && (
        <label className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border-strong px-6 py-10 text-center hover:border-accent-500 hover:bg-selected", busy && "pointer-events-none opacity-60")}>
          <FileSpreadsheet size={26} className="text-text-faint" />
          <span className="text-[14px] font-medium">{busy ? "Uploading…" : "Choose a CSV or Excel file"}</span>
          <span className="text-[12.5px] text-text-faint">First row is the header.</span>
          <input type="file" accept=".csv,.xlsx,text/csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
        </label>
      )}

      {step === "map" && preview && (
        <div className="flex flex-col gap-4">
          <Field label="Import mode" hint={mode === "upsert" ? "Insert new rows; update rows whose key already exists." : mode === "update" ? "Only update rows that already exist." : "Only add new rows."}>
            <Segmented label="Import mode" value={mode} onChange={setMode} items={[{ value: "upsert", label: "Upsert" }, { value: "insert", label: "Insert" }, { value: "update", label: "Update" }]} />
          </Field>
          {mode !== "insert" && (
            <Field label="Match existing rows on" error={needsKey ? "Pick the field that identifies a row." : null}>
              <div className="flex flex-wrap gap-1.5">
                {cols.filter((f) => mapped.includes(f.name)).map((f) => (
                  <label key={f.name} className={cn("flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[13px]", matchOn.includes(f.name) ? "border-accent-500 bg-selected" : "border-border hover:bg-hover")}>
                    <input type="checkbox" checked={matchOn.includes(f.name)} onChange={() => setMatchOn((m) => (m.includes(f.name) ? m.filter((x) => x !== f.name) : [...m, f.name]))} className="accent-[var(--accent-action)]" />
                    <span className="font-mono">{f.name}</span>
                  </label>
                ))}
              </div>
            </Field>
          )}
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[520px] text-[13px]">
              <thead className="bg-sunken text-left text-[12.5px] text-text-muted">
                <tr>
                  <th className="border-b border-border px-3 py-2 font-medium">File column</th>
                  <th className="border-b border-border px-3 py-2 font-medium">Sample</th>
                  <th className="border-b border-border px-3 py-2 font-medium">Goes into field</th>
                </tr>
              </thead>
              <tbody>
                {header.map((h, j) => (
                  <tr key={h} className="border-b border-border last:border-0">
                    <td className="px-3 py-1.5 font-medium">{h}</td>
                    <td className="max-w-[180px] truncate px-3 py-1.5 text-text-muted">{preview.sample_rows[0]?.[j]}</td>
                    <td className="px-3 py-1.5">
                      <Select value={mapping[h] ?? ""} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })} aria-label={`Field for ${h}`}>
                        <option value="">Skip this column</option>
                        {cols.map((f) => <option key={f.name} value={f.name}>{f.name} · {typeMeta(f.type).label}</option>)}
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" checked={atomic} onChange={(e) => setAtomic(e.target.checked)} className="mt-0.5 accent-[var(--accent-action)]" />
            <span>Stop at the first bad row<span className="block text-[12.5px] text-text-faint">Then either every row is written or none. Otherwise bad rows are skipped and listed on the job for you to fix.</span></span>
          </label>
          {missingRequired.length > 0 && mode !== "update" && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              Required fields not mapped: {missingRequired.map((f) => f.name).join(", ")}. New rows without them will fail.
            </p>
          )}
          <p className="text-[12.5px] text-text-faint">The file is checked on the server first; nothing is written until you commit the job from Import / Export.</p>
        </div>
      )}
    </Dialog>
  );
}

/* ---------- bulk edit / delete ---------- */

export function BulkEditDialog({ fields, count, matching, onClose, onApply }: { fields: SchemaField[]; count: number; /** Rows matching the view in all, offered as "edit all matching" when more than `count`. */ matching?: number | null; onClose: () => void; onApply: (f: SchemaField, v: unknown, everyMatching: boolean) => void }) {
  const [every, setEvery] = useState(false);
  const offer = matching != null && matching > count;
  const all = every && offer;
  const n = all ? matching! : count;
  const editable = fields.filter((f) => !f.unique && f.type !== "TABLE" && f.type !== "JSON" && f.type !== "FILE" && f.type !== "MULTIFILE");
  const [name, setName] = useState(editable.find((f) => f.type === "SELECT")?.name ?? editable[0]?.name ?? "");
  const f = editable.find((x) => x.name === name);
  const [value, setValue] = useState<unknown>(null);
  const err = f ? validateValue(f, coerce(f, value)) : null;
  return (
    <Dialog
      title={`Edit ${plural(n, "row")}`}
      description="Set one field to the same value on every row chosen. Unique fields can't be bulk-edited."
      icon={<Pencil size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!f || !!err} onClick={() => f && onApply(f, coerce(f, value), all)}>Apply to {plural(n, "row")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Field">
          <Select value={name} onChange={(e) => { setName(e.target.value); setValue(null); }}>
            {editable.map((x) => <option key={x.name} value={x.name}>{x.name} · {typeMeta(x.type).label}</option>)}
          </Select>
        </Field>
        {f && (
          <Field label="New value" error={value !== null ? err : null}>
            <FieldControl id="bulk-value" field={f} value={value} onChange={setValue} invalid={value !== null && !!err} />
          </Field>
        )}
        <p className="text-[13px] text-text-muted">
          Are you sure you want to change {all ? <>all <strong className="text-text">{plural(n, "row")}</strong> matching this view, including those not loaded</> : <>the <strong className="text-text">{plural(n, "row")}</strong> you selected</>}? Undo is offered only for the rows you selected.
        </p>
        {offer && (
          <MatchingOption checked={every} onChange={setEvery} note="Includes rows that are not loaded on this page. The filter is checked again as it runs.">
            Edit all {plural(matching!, "matching row")}
          </MatchingOption>
        )}
      </div>
    </Dialog>
  );
}

/** Shown when the row pop-up is dismissed (outside click, Esc, the X) or moves to another row while it holds edits that are not saved.
 *  Esc, the X and the backdrop all mean "keep editing": nothing is lost by dismissing this prompt itself. */
export function UnsavedDialog({ isNew, stem, count, saving, onKeep, onDiscard, onSave }: { isNew: boolean; stem: string; count: number; saving: boolean; onKeep: () => void; onDiscard: () => void; onSave: () => void }) {
  return (
    <Dialog
      title={isNew ? `Save this new ${stem} row?` : "Save your changes?"}
      description={isNew ? `${plural(count, "field")} filled in, not saved yet.` : `${plural(count, "unsaved change")} to this row.`}
      icon={<Save size={16} />}
      onClose={onKeep}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onKeep} disabled={saving}>Keep editing</Button>
          <Button variant="danger-ghost" onClick={onDiscard} disabled={saving}>Discard</Button>
          <Button variant="primary" autoFocus loading={saving} onClick={onSave}>Save</Button>
        </>
      }
    >
      <p className="text-[13px] text-text-muted">
        {isNew ? "Discard closes this window and throws away what you entered." : "Discard drops your edits; the row stays as it was."}
      </p>
    </Dialog>
  );
}

export function DeleteDialog({ count, matching, table, onClose, onConfirm }: { count: number; /** Rows matching the view in all, offered as "delete all matching" when more than `count`. */ matching?: number | null; table: string; onClose: () => void; onConfirm: (everyMatching: boolean) => void }) {
  const [every, setEvery] = useState(false);
  const offer = matching != null && matching > count;
  const all = every && offer;
  const n = all ? matching! : count;
  const big = n >= 25;
  const [typed, setTyped] = useState("");
  return (
    <Dialog
      title={`Delete ${plural(n, "row")} from ${table}?`}
      description="Rows are soft-deleted to Trash and can be restored from there."
      icon={<Trash2 size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={big && typed !== table} onClick={() => onConfirm(all)}>Delete {plural(n, "row")}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13px] text-text-muted">
        <p>
          Are you sure you want to delete {all ? <>all <strong className="text-text">{plural(n, "row")}</strong> matching this view, including those not loaded</> : <>the <strong className="text-text">{plural(n, "row")}</strong> you selected</>}?
        </p>
        {offer && (
          <MatchingOption checked={every} onChange={setEvery} note="Includes rows that are not loaded on this page. The filter is checked again as it runs.">
            Delete all {plural(matching!, "matching row")}
          </MatchingOption>
        )}
        {big ? (
          <Field label={<>Type <code className="rounded bg-active px-1 font-mono">{table}</code> to confirm</>}>
            <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} mono />
          </Field>
        ) : (
          <p>Anything that references these rows keeps its value but will point at a deleted row until it's restored.</p>
        )}
      </div>
    </Dialog>
  );
}
