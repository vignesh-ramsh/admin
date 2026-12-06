import { useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Check, Code2, Download, FileSpreadsheet, Pencil, Trash2, Upload } from "lucide-react";
import type { SchemaField } from "@engine/api/types";
import { cn } from "../../lib/cn";
import { formatNumber, plural } from "../../lib/format";
import { typeMeta } from "../../lib/fieldTypes";
import { Button } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field, Input, Select } from "../../ui/Inputs";
import { Segmented, Tabs } from "../../ui/Tabs";
import { CodeBlock } from "../../ui/Code";
import { coerce, FieldControl, validateValue } from "./cells";
import type { TableInfo } from "./model";

/* ---------- API snippet: the current view as code ---------- */

function toPy(v: unknown, indent = 4): string {
  return JSON.stringify(v, null, indent).replace(/\btrue\b/g, "True").replace(/\bfalse\b/g, "False").replace(/\bnull\b/g, "None");
}

export function ApiDialog({ table, filters, search, orderBy, onClose }: { table: string; filters: Record<string, unknown> | null; search: string[]; orderBy: string[]; onClose: () => void }) {
  const [lang, setLang] = useState<"js" | "curl" | "py">("js");
  const body = { table, filters, search: search.length ? search : null, order_by: orderBy, after: null, limit: 50 };
  const js = `import { call } from "./api/client";\n\nconst page = await call<RowPage>("list_rows", ${JSON.stringify(body, null, 2)}, { method: "QUERY" });\n// page.rows, page.next_cursor → pass as \`after\` for the next 50`;
  const curl = `curl -X POST "$ARC_URL/api/v1/admin.list_rows" \\\n  -H "Content-Type: application/json" \\\n  -H "X-CSRF-Token: $CSRF" \\\n  -b "arc_session=$ARC_SESSION; csrf_token=$CSRF" \\\n  -d '${JSON.stringify(body)}'`;
  const py = `rows = await arc.relay.list(\n    "${table}",\n    filters=${filters ? toPy(filters).replace(/\n/g, "\n    ") : "None"},\n    order_by=${JSON.stringify(orderBy)},\n    limit=50,\n)${search.length ? `\n# search=${JSON.stringify(search)} is admin.list_rows only — express it as a\n# {"contains": …} filter when calling arc.relay directly.` : ""}`;
  return (
    <Dialog title="Use this view in code" description="The exact request behind what you're looking at. Filters, search and sort included." icon={<Code2 size={16} />} onClose={onClose} size="lg">
      <Tabs className="-mx-1 mb-3" value={lang} onChange={setLang} items={[{ value: "js", label: "TypeScript" }, { value: "curl", label: "cURL" }, { value: "py", label: "Python · arc.relay" }]} />
      <CodeBlock lang="text" code={lang === "js" ? js : lang === "curl" ? curl : py} />
      <p className="mt-3 text-[12.5px] text-text-faint">Endpoint <code className="text-text-muted">/api/v1/admin.list_rows</code> · roles: Superuser · cursor-paginated, 50 rows per page.</p>
    </Dialog>
  );
}

/* ---------- export: a background data job ---------- */

export function ExportDialog({ table, matching, selected, visibleCols, allCols, onClose, onStart }: { table: string; matching: number; selected: number; visibleCols: number; allCols: number; onClose: () => void; onStart: (summary: string, info: { format: "csv" | "xlsx"; count: number | null; allColumns: boolean }) => void }) {
  const [format, setFormat] = useState<"csv" | "xlsx">("csv");
  const [scope, setScope] = useState<"view" | "selected" | "all">(selected ? "selected" : "view");
  const [cols, setCols] = useState<"visible" | "all">("visible");
  const count = scope === "selected" ? selected : scope === "view" ? matching : null;
  return (
    <Dialog
      title={`Export ${table}`}
      description="Runs as a background job. You'll find the file under Import / Export when it's ready."
      icon={<Download size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Download size={14} />} onClick={() => onStart(`${count === null ? "All rows" : plural(count, "row")} as ${format.toUpperCase()}`, { format, count, allColumns: cols === "all" })}>Start export</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Format">
          <Segmented label="Format" value={format} onChange={setFormat} items={[{ value: "csv", label: "CSV" }, { value: "xlsx", label: "Excel (.xlsx)" }]} />
        </Field>
        <Field label="Rows">
          <div className="flex flex-col gap-1.5">
            {([["view", `Rows in this view`, matching], ["selected", "Selected rows", selected], ["all", "Every row in the table", null]] as const).map(([v, l, n]) => (
              <label key={v} className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px]", scope === v ? "border-accent-500 bg-selected" : "border-border hover:bg-hover", v === "selected" && !selected && "pointer-events-none opacity-40")}>
                <input type="radio" name="scope" checked={scope === v} onChange={() => setScope(v)} className="accent-[var(--accent-action)]" />
                <span className="flex-1">{l}</span>
                {n !== null && <span className="text-text-faint tnum">{formatNumber(n)}</span>}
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

/* ---------- import: upload → map → validate → commit ---------- */

const SAMPLE_CSV = `Employee Code,Full Name,Email,Status,Joined On,Salary,Remote\nEMP-1301,Rhea Kulkarni,rhea.kulkarni@example.com,Active,2026-11-03,2150000,yes\nEMP-1302,Tomas Berg,tomas.berg@example.com,Probation,2026-11-17,94000,no\nEMP-1303,Ngozi Eze,ngozi.eze@example,Active,2026-11-24,2600000,yes\nEMP-1043,Priya Lee,priya.lee@example.com,On Leave,2019-06-11,3100000,no`;

function parseCsv(text: string): string[][] {
  return text.trim().split(/\r?\n/).map((l) => l.split(",").map((c) => c.trim().replace(/^"|"$/g, "")));
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export interface ImportInfo { file: string; mode: "insert" | "update" | "upsert"; total: number; failed: number; mapping: Record<string, string>; errors: { row: number; message: string; raw: Record<string, string> }[] }

export function ImportDialog({ table, fields, onClose, onDone }: { table: TableInfo; fields: SchemaField[]; onClose: () => void; onDone: (summary: string, info: ImportInfo) => void }) {
  const [step, setStep] = useState<"upload" | "map" | "check">("upload");
  const [fileName, setFileName] = useState("");
  const [grid, setGrid] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"insert" | "update" | "upsert">("upsert");
  const cols = fields.filter((f) => f.type !== "TABLE" && f.type !== "FILE" && f.type !== "MULTIFILE");

  const load = (name: string, text: string) => {
    const g = parseCsv(text);
    setFileName(name);
    setGrid(g);
    const m: Record<string, string> = {};
    for (const h of g[0] ?? []) {
      const hit = cols.find((f) => norm(f.name) === norm(h)) ?? cols.find((f) => norm(h).includes(norm(f.name)) || norm(f.name).includes(norm(h)));
      m[h] = hit?.name ?? "";
    }
    setMapping(m);
    setStep("map");
  };

  const header = grid[0] ?? [];
  const body = grid.slice(1);
  const problems = useMemo(() => {
    const out: { row: number; col: string; msg: string }[] = [];
    body.forEach((r, i) => {
      header.forEach((h, j) => {
        const f = cols.find((x) => x.name === mapping[h]);
        if (!f) return;
        let raw: unknown = r[j];
        if (f.type === "BOOLEAN") raw = /^(yes|true|1)$/i.test(String(raw));
        if (f.type === "SELECT" && raw && !(f.options ?? []).includes(String(raw))) out.push({ row: i + 2, col: h, msg: `“${raw}” isn't one of ${f.name}'s options` });
        const e = validateValue(f, coerce(f, raw));
        if (e) out.push({ row: i + 2, col: h, msg: `${f.name}: ${e}` });
      });
    });
    return out;
  }, [body, header, mapping, cols]);
  const mapped = Object.values(mapping).filter(Boolean).length;
  const missingRequired = cols.filter((f) => f.required && !Object.values(mapping).includes(f.name));

  return (
    <Dialog
      title={`Import into ${table.table}`}
      description={step === "upload" ? "CSV or Excel. Columns are matched to fields by name; you can change any match." : step === "map" ? `${fileName} · ${plural(body.length, "row")} · ${header.length} columns` : "Nothing is written until you commit."}
      icon={<Upload size={16} />}
      onClose={onClose}
      size="lg"
      footer={
        step === "map" ? (
          <>
            <Button variant="ghost" onClick={() => setStep("upload")}>Back</Button>
            <Button variant="primary" disabled={!mapped} onClick={() => setStep("check")} icon={<ArrowRight size={14} />}>Validate {plural(body.length, "row")}</Button>
          </>
        ) : step === "check" ? (
          <>
            <Button variant="ghost" onClick={() => setStep("map")}>Back to mapping</Button>
            <Button variant="primary" icon={<Check size={14} />} onClick={() => onDone(`${plural(body.length - new Set(problems.map((p) => p.row)).size, "row")} ${mode === "insert" ? "inserted" : mode === "update" ? "updated" : "upserted"}`, { file: fileName, mode, total: body.length, failed: new Set(problems.map((p) => p.row)).size, mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)), errors: problems.map((p) => ({ row: p.row, message: p.msg, raw: Object.fromEntries(header.map((h, k) => [h, body[p.row - 2]?.[k] ?? ""])) })) })}>
              Commit {formatNumber(body.length - new Set(problems.map((p) => p.row)).size)} valid rows
            </Button>
          </>
        ) : undefined
      }
    >
      {step === "upload" && (
        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border-strong px-6 py-10 text-center hover:border-accent-500 hover:bg-selected">
            <FileSpreadsheet size={26} className="text-text-faint" />
            <span className="text-[14px] font-medium">Drop a CSV here, or choose a file</span>
            <span className="text-[12.5px] text-text-faint">First row is the header. Up to 50,000 rows.</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) load(f.name, await f.text()); }} />
          </label>
          <button type="button" onClick={() => load("new-hires-nov.csv", SAMPLE_CSV)} className="self-center text-[13px] font-medium text-accent-700 hover:underline dark:text-accent-300">Or try a sample file</button>
        </div>
      )}

      {step === "map" && (
        <div className="flex flex-col gap-4">
          <Field label="Import mode" hint={mode === "upsert" ? "Insert new rows; update rows whose unique key already exists." : mode === "update" ? "Only update rows that already exist, matched on a unique key." : "Only add new rows; existing keys are reported as errors."}>
            <Segmented label="Import mode" value={mode} onChange={setMode} items={[{ value: "upsert", label: "Upsert" }, { value: "insert", label: "Insert" }, { value: "update", label: "Update" }]} />
          </Field>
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
                    <td className="max-w-[180px] truncate px-3 py-1.5 text-text-muted">{body[0]?.[j]}</td>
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
          {missingRequired.length > 0 && mode !== "update" && (
            <p className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] text-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              Required fields not mapped: {missingRequired.map((f) => f.name).join(", ")}. New rows without them will fail.
            </p>
          )}
        </div>
      )}

      {step === "check" && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-3 gap-2">
            {[["Rows", body.length, "text-text"], ["Ready", body.length - new Set(problems.map((p) => p.row)).size, "text-success"], ["With errors", new Set(problems.map((p) => p.row)).size, "text-danger"]].map(([l, n, c]) => (
              <div key={l as string} className="rounded-lg border border-border p-3">
                <p className="text-[12.5px] text-text-faint">{l}</p>
                <p className={cn("text-[22px] font-semibold tnum", c as string)}>{formatNumber(n as number)}</p>
              </div>
            ))}
          </div>
          {problems.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border text-[13px]">
              {problems.map((p, i) => (
                <li key={i} className="flex gap-3 px-3 py-2">
                  <span className="shrink-0 font-mono text-[12px] text-text-faint">row {p.row}</span>
                  <span className="text-danger">{p.msg}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-[13px] text-success"><Check size={14} /> Every row passed validation.</p>
          )}
          <p className="text-[12.5px] text-text-faint">Rows with errors are skipped and can be downloaded, fixed and re-uploaded from the job page.</p>
        </div>
      )}
    </Dialog>
  );
}

/* ---------- bulk edit / delete ---------- */

export function BulkEditDialog({ fields, count, onClose, onApply }: { fields: SchemaField[]; count: number; onClose: () => void; onApply: (f: SchemaField, v: unknown) => void }) {
  const editable = fields.filter((f) => !f.unique && f.type !== "TABLE" && f.type !== "JSON" && f.type !== "FILE" && f.type !== "MULTIFILE");
  const [name, setName] = useState(editable.find((f) => f.type === "SELECT")?.name ?? editable[0]?.name ?? "");
  const f = editable.find((x) => x.name === name);
  const [value, setValue] = useState<unknown>(null);
  const err = f ? validateValue(f, coerce(f, value)) : null;
  return (
    <Dialog
      title={`Edit ${plural(count, "row")}`}
      description="Set one field to the same value on every selected row. Unique fields can't be bulk-edited."
      icon={<Pencil size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!f || !!err} onClick={() => f && onApply(f, coerce(f, value))}>Apply to {plural(count, "row")}</Button>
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
      </div>
    </Dialog>
  );
}

export function DeleteDialog({ count, table, onClose, onConfirm }: { count: number; table: string; onClose: () => void; onConfirm: () => void }) {
  const big = count >= 25;
  const [typed, setTyped] = useState("");
  return (
    <Dialog
      title={`Delete ${plural(count, "row")} from ${table}?`}
      description="Rows are soft-deleted to Trash and can be restored from there."
      icon={<Trash2 size={16} />}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={big && typed !== table} onClick={onConfirm}>Delete {plural(count, "row")}</Button>
        </>
      }
    >
      {big ? (
        <Field label={<>Type <code className="rounded bg-active px-1 font-mono">{table}</code> to confirm</>}>
          <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} mono />
        </Field>
      ) : (
        <p className="text-[13px] text-text-muted">Anything that references these rows keeps its value but will point at a deleted row until it's restored.</p>
      )}
    </Dialog>
  );
}
