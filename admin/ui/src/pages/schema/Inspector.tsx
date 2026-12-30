import { useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, Copy, Info, Search, Trash2, X } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { CATEGORY_LABEL, DEFAULT_LENGTH, isListable, physicalName, sanitizeFieldName, typeMeta, TYPES, UNSET_LENGTH, usesDecimal, usesLength, usesMinLength, usesOptions, usesReference, type TypeCategory } from "../../lib/fieldTypes";
import { formatNumber } from "../../lib/format";
import type { SchemaFile } from "../../data/schemaFiles";
import { Button, IconButton } from "../../ui/Button";
import { CONTROL, Field, Input, Select, Switch } from "../../ui/Inputs";
import { Popover } from "../../ui/Popover";
import { TypeTile } from "./FieldList";
import type { Issue } from "./logic";

/** The fields of a table a reference can store instead of its id: Postgres can only point a foreign key at a unique
 *  column (pgdb.migrate.resolve_ref_columns refuses any other), and a TABLE field is not a column at all. */
function keyFields(fields: SchemaField[]): SchemaField[] {
  return fields.filter((x) => x.unique && x.type !== "TABLE" && x.type !== "JSON" && x.type !== "MULTIFILE");
}

/** What the two length boxes add up to. */
function lengthHint(f: SchemaField): string {
  const max = f.length ?? UNSET_LENGTH;
  if (!usesMinLength(f.type) || !f.min_length) return "Characters. Values longer than the max are rejected.";
  return f.min_length === max ? `Every value has exactly ${max} characters.` : `Values have ${f.min_length} to ${max} characters. An empty value is still allowed unless the field is Required.`;
}

export function TypePicker({ value, onPick, anchor, open, onClose }: { value: string; onPick: (t: string) => void; anchor: HTMLElement | null; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const list = TYPES.filter((t) => !q || `${t.type} ${t.label} ${t.hint}`.toLowerCase().includes(q.toLowerCase()));
  const cats = [...new Set(list.map((t) => t.category))] as TypeCategory[];
  return (
    <Popover anchor={anchor} open={open} onClose={() => { onClose(); setQ(""); }} width={380} title="Field type" className="p-2">
      <div className="relative mb-2">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-faint" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { onPick(list[0].type); setQ(""); } }} placeholder="Find a type…" aria-label="Find a type" className={cn(CONTROL, "h-8 pl-8 max-sm:h-10")} />
      </div>
      <div className="max-h-[400px] overflow-y-auto">
        {cats.map((c) => (
          <div key={c} className="mb-1.5">
            <p className="px-1.5 pb-1 text-[12px] font-medium text-text-faint">{CATEGORY_LABEL[c]}</p>
            <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-2">
              {list.filter((t) => t.category === c).map((t) => (
                <button key={t.type} type="button" onClick={() => { onPick(t.type); setQ(""); }} className={cn("flex items-start gap-2 rounded-lg p-1.5 text-left hover:bg-hover max-sm:p-2.5", t.type === value && "bg-selected")}>
                  <TypeTile type={t.type} size="sm" />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-[13px] font-medium">{t.label}{t.type === value && <Check size={12} className="text-accent-700 dark:text-accent-300" />}</span>
                    <span className="block text-[12px] leading-snug text-text-faint">{t.hint}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Popover>
  );
}

function OptionsEditor({ field: f, onChange, usage }: { field: SchemaField; onChange: (p: Partial<SchemaField>) => void; usage: Map<string, number> }) {
  const [v, setV] = useState("");
  const opts = f.options ?? [];
  const add = (raw: string) => {
    const items = raw.split(/[\n,|]+/).map((x) => x.trim()).filter((x) => x && !opts.includes(x));
    if (items.length) onChange({ options: [...opts, ...items] });
    setV("");
  };
  const mv = (i: number, d: number) => {
    const n = opts.slice();
    [n[i], n[i + d]] = [n[i + d], n[i]];
    onChange({ options: n });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1">
        {opts.map((o, i) => (
          <li key={o} className="group flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface pl-2.5 pr-1 text-[13px]">
            <span className="min-w-0 flex-1 truncate">{o}</span>
            {usage.get(o) ? <span className="text-[12px] text-text-faint tnum">{formatNumber(usage.get(o)!)} rows</span> : null}
            {f.default === o && <span className="rounded bg-active px-1 text-[11px] text-text-muted">default</span>}
            <span className="flex opacity-0 group-hover:opacity-100 max-md:opacity-100">
              <IconButton size="xs" label={`Move ${o} up`} icon={<ArrowUp size={12} />} disabled={i === 0} onClick={() => mv(i, -1)} />
              <IconButton size="xs" label={`Move ${o} down`} icon={<ArrowDown size={12} />} disabled={i === opts.length - 1} onClick={() => mv(i, 1)} />
            </span>
            <IconButton size="xs" label={`Remove ${o}`} icon={<X size={12} />} onClick={() => onChange({ options: opts.filter((x) => x !== o), ...(f.default === o ? { default: undefined } : {}) })} />
          </li>
        ))}
      </ul>
      <Input value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(v); } }} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (/[\n,|]/.test(t)) { e.preventDefault(); add(t); } }} placeholder="Add option, Enter — or paste a list" aria-label="Add option" />
    </div>
  );
}

export function Inspector({
  field: f,
  saved,
  file,
  files,
  issues,
  optionUsage,
  audited,
  onChange,
  onRemove,
  onDuplicate,
  onClose,
  nameRef,
}: {
  field: SchemaField;
  saved: SchemaField | undefined;
  file: SchemaFile;
  files: SchemaFile[];
  issues: Issue[];
  /** Rows per stored value of this field, from the live table (empty until it is migrated). */
  optionUsage: Map<string, number>;
  /** The table keeps an audit trail (a patch: the table it extends): the field's audit switches show. */
  audited: boolean;
  onChange: (patch: Partial<SchemaField>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onClose?: () => void;
  nameRef?: React.Ref<HTMLInputElement>;
}) {
  const [typeOpen, setTypeOpen] = useState(false);
  const typeBtn = useRef<HTMLButtonElement>(null);
  const m = typeMeta(f.type);
  const system = !!file.content.system;
  const schemas = files.filter((x) => x.kind === "schemas");
  const target = schemas.find((x) => x.name === f.target);
  const mine = issues.filter((x) => x.fieldId === f.id);
  const typeChanged = saved && saved.type !== f.type;
  const renamed = saved && saved.name !== f.name;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
        <TypeTile type={f.type} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-[14px] font-semibold">{f.name || "unnamed"}</p>
          <p className="text-[12px] text-text-faint" title="Stable id — it never changes, which is how a rename is told apart from drop + add">
            id <span className="font-mono">{f.id}</span>{saved ? " · in database" : " · new"}
          </p>
        </div>
        <IconButton label="Duplicate field (⌘D)" icon={<Copy size={15} />} onClick={onDuplicate} />
        <IconButton label="Remove field (⌫)" icon={<Trash2 size={15} />} onClick={onRemove} className="hover:text-danger" />
        {onClose && <IconButton label="Close" icon={<X size={16} />} onClick={onClose} />}
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        {mine.length > 0 && (
          <ul className="flex flex-col gap-1 border-b border-border bg-danger-bg/50 px-4 py-2.5">
            {mine.map((x, i) => <li key={i} className="flex items-start gap-1.5 text-[12.5px] text-danger"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{x.message}</li>)}
          </ul>
        )}
        <div className="flex flex-col gap-4 p-4">
          <Field label="Name" htmlFor="fi-name" hint={renamed ? <>Renames the column <span className="font-mono">{saved!.name}</span> → <span className="font-mono">{f.name}</span>. Data is kept.</> : "The column name. Lowercase letters, digits and _."}>
            <Input id="fi-name" ref={nameRef} mono value={f.name} onChange={(e) => onChange({ name: sanitizeFieldName(e.target.value) })} placeholder="field_name" invalid={mine.some((x) => /name|used twice|automatically|start with/.test(x.message))} spellCheck={false} autoComplete="off" />
          </Field>

          <Field label="Type">
            <button ref={typeBtn} type="button" onClick={() => setTypeOpen((v) => !v)} className={cn(CONTROL, "flex h-10 items-center gap-2.5 px-2 text-left")}>
              <TypeTile type={f.type} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-tight">{m.label}</span>
                <span className="block truncate text-[12px] leading-tight text-text-faint">{m.hint}</span>
              </span>
              <ChevronDown size={14} className="text-text-faint" />
            </button>
          </Field>
          <TypePicker
            value={f.type}
            anchor={typeBtn.current}
            open={typeOpen}
            onClose={() => setTypeOpen(false)}
            onPick={(t) => {
              setTypeOpen(false);
              if (t === f.type) return;
              onChange({ type: t, target: undefined, target_field: undefined, options: t === "SELECT" ? f.options ?? [] : undefined, length: usesLength(t) ? f.length ?? (t === "EMAIL" ? 254 : t === "PHONE" ? 32 : DEFAULT_LENGTH) : undefined, min_length: usesMinLength(t) ? f.min_length : undefined, precision: t === "DECIMAL" ? 12 : undefined, scale: t === "DECIMAL" ? 2 : undefined, default: undefined, auto_generate: t === "UUID" && !f.primary_key ? true : undefined });
            }}
          />
          {typeChanged && (
            <p className="-mt-2 flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[12.5px] leading-snug text-warning">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>Was <strong>{typeMeta(saved!.type).label}</strong>. Changing the type rewrites the column; the review step shows how many rows convert.</span>
            </p>
          )}

          {usesLength(f.type) && (
            <Field label={usesMinLength(f.type) ? "Length" : "Max length"} hint={lengthHint(f)}>
              {usesMinLength(f.type) && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex flex-col gap-1 text-[12px] text-text-faint">Min<Input type="number" min={1} placeholder="No minimum" value={f.min_length ?? ""} onChange={(e) => onChange({ min_length: e.target.value ? Number(e.target.value) : undefined })} className="tnum" /></label>
                  <label className="flex flex-col gap-1 text-[12px] text-text-faint">Max<Input type="number" min={1} placeholder={String(UNSET_LENGTH)} value={f.length ?? ""} onChange={(e) => onChange({ length: e.target.value ? Number(e.target.value) : undefined })} className="tnum" /></label>
                </div>
              )}
              <div className={cn("flex items-center gap-1.5", usesMinLength(f.type) && "mt-1.5")}>
                {!usesMinLength(f.type) && <Input type="number" min={1} aria-label="Max length" value={f.length ?? ""} onChange={(e) => onChange({ length: e.target.value ? Number(e.target.value) : undefined })} className="w-24 tnum" />}
                {[20, 60, 140, 255].map((n) => (
                  <button key={n} type="button" onClick={() => onChange({ length: n })} className={cn("h-7 rounded-md px-2 text-[12.5px] tnum max-sm:h-9", f.length === n ? "bg-selected font-medium text-text" : "text-text-faint hover:bg-hover")}>{n}</button>
                ))}
              </div>
            </Field>
          )}

          {usesOptions(f.type) && (
            <Field label={`Options · ${(f.options ?? []).length}`}>
              <OptionsEditor field={f} onChange={onChange} usage={optionUsage} />
            </Field>
          )}

          {usesDecimal(f.type) && (
            <Field label="Precision and scale" hint={<>Largest value: <span className="font-mono">{formatNumber(Number("9".repeat(Math.max(1, (f.precision ?? 12) - (f.scale ?? 2))) + (f.scale ? "." + "9".repeat(f.scale) : "")), f.scale ?? 2)}</span></>}>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[12px] text-text-faint">Total digits<Input type="number" min={1} max={38} value={f.precision ?? 12} onChange={(e) => onChange({ precision: Number(e.target.value) })} className="tnum" /></label>
                <label className="flex flex-col gap-1 text-[12px] text-text-faint">After the point<Input type="number" min={0} max={f.precision ?? 12} value={f.scale ?? 2} onChange={(e) => onChange({ scale: Number(e.target.value) })} className="tnum" /></label>
              </div>
            </Field>
          )}

          {usesReference(f.type) && (
            <>
              <Field label={f.type === "TABLE" ? "Child table" : "Points to"} hint={f.type === "TABLE" ? "Only schemas marked Child can be used." : `Stores the ${f.target ?? "target"} row's id.`}>
                <Select value={f.target ?? ""} onChange={(e) => onChange({ target: e.target.value || undefined, target_field: undefined })}>
                  <option value="">Choose a table…</option>
                  {schemas.filter((s) => (f.type === "TABLE" ? s.content.child : !s.content.child)).map((s) => <option key={`${s.plugin}/${s.name}`} value={s.name}>{s.name} · {s.plugin}</option>)}
                </Select>
              </Field>
              {f.type === "REFERENCE" && target && (
                <Field
                  label="Stores"
                  hint={
                    <>
                      {f.target_field ? <>The value of <span className="font-mono">{physicalName(target.name)}.{f.target_field}</span> in the row it points at, not its id.</> : <>The id of the row it points at.</>}{" "}
                      Only a unique field can be chosen instead{keyFields(target.content.fields).length ? "." : `: ${target.name} has none yet.`}
                    </>
                  }
                >
                  <Select value={f.target_field ?? ""} onChange={(e) => onChange({ target_field: e.target.value || undefined })}>
                    <option value="">id (the row&apos;s own id)</option>
                    {/* A value that is no longer valid stays visible, so choosing it again is not a mystery. */}
                    {f.target_field && !keyFields(target.content.fields).some((x) => x.name === f.target_field) && <option value={f.target_field}>{f.target_field} (not unique)</option>}
                    {keyFields(target.content.fields).map((x) => <option key={x.name} value={x.name}>{x.name} · {typeMeta(x.type).label}, unique</option>)}
                  </Select>
                </Field>
              )}
            </>
          )}

          {!usesReference(f.type) && f.type !== "JSON" && f.type !== "FILE" && f.type !== "MULTIFILE" && f.type !== "UUID" && (
            <Field label="Default" hint="Used when a row is created without a value.">
              {f.type === "SELECT" ? (
                <Select value={String(f.default ?? "")} onChange={(e) => onChange({ default: e.target.value || undefined })}>
                  <option value="">No default</option>
                  {(f.options ?? []).map((o) => <option key={o}>{o}</option>)}
                </Select>
              ) : f.type === "BOOLEAN" ? (
                <Select value={f.default === undefined ? "" : String(f.default)} onChange={(e) => onChange({ default: e.target.value === "" ? undefined : e.target.value === "true" })}>
                  <option value="">No default</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              ) : (
                <Input value={String(f.default ?? "")} type={f.type === "DATE" ? "date" : "text"} onChange={(e) => onChange({ default: e.target.value === "" ? undefined : e.target.value })} placeholder="No default" />
              )}
            </Field>
          )}

          <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {[
              ...(f.type === "UUID" && !f.primary_key
                ? [{ k: "auto_generate" as const, label: "Auto Generate", hint: "Leave it empty on a new row and a unique id is made for you. Switch off to always enter it yourself.", on: !!f.auto_generate, set: (v: boolean) => onChange({ auto_generate: v || undefined }) }]
                : []),
              { k: "required" as const, label: "Required", hint: "Every row must have a value.", on: !!f.required, set: (v: boolean) => onChange({ required: v }) },
              { k: "unique" as const, label: "Unique", hint: "No two rows share a value. Adds a unique index.", on: !!f.unique, set: (v: boolean) => onChange({ unique: v }) },
              isListable(f.type)
                ? { k: "list" as const, label: "Show in Data Browser list", hint: "Off keeps it in the row panel only.", on: f.list !== false, set: (v: boolean) => onChange({ list: v }), off: false }
                : { k: "list" as const, label: "Show in Data Browser list", hint: `Not applicable: a ${typeMeta(f.type).label} field is never a column of the list.`, on: false, set: () => undefined, off: true },
              ...(system && f.type === "UUID"
                ? [{ k: "primary_key" as const, label: "Primary key", hint: "The id of each row, filled in for you. A system table has exactly one.", on: !!f.primary_key, set: (v: boolean) => onChange(v ? { primary_key: true, auto_generate: undefined } : { primary_key: undefined }) }]
                : []),
              ...(audited && f.type !== "TABLE"
                ? [
                    { k: "audit_ignore" as const, label: "Ignore in audit trail", hint: "Never recorded in the history, even when the row changes in other fields too. A change to only ignored fields writes no history.", on: !!f.audit_ignore, set: (v: boolean) => onChange({ audit_ignore: v || undefined }) },
                    { k: "audit_hide" as const, label: "Hide value in audit trail", hint: "A change is recorded, but its value is shown as ****, before and after. For a password hash or a token.", on: !!f.audit_hide, set: (v: boolean) => onChange({ audit_hide: v || undefined }) },
                  ]
                : []),
            ].map((x) => (
              <label key={x.k} className={cn("flex items-start gap-3 px-3 py-2.5", "off" in x && x.off ? "cursor-not-allowed" : "cursor-pointer hover:bg-hover")}>
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-[13px] font-medium", "off" in x && x.off && "text-text-faint")}>{x.label}</span>
                  <span className="block text-[12px] text-text-faint">{x.hint}</span>
                </span>
                <Switch checked={x.on} onChange={x.set} label={x.label} disabled={"off" in x && x.off} />
              </label>
            ))}
          </div>

          <p className="flex items-start gap-2 text-[12px] leading-snug text-text-faint">
            <Info size={13} className="mt-0.5 shrink-0" />
            Where it shows in Row Details comes from the tab, section and column breaks above it: drag the field, or add a break, to move it.
          </p>

          <p className="flex items-start gap-2 text-[12px] leading-snug text-text-faint">
            <Info size={13} className="mt-0.5 shrink-0" />
            Column type: <span className="font-mono text-text-muted">{f.type === "TABLE" ? "none (child rows)" : `${f.type}${usesLength(f.type) ? `(${f.length ?? UNSET_LENGTH})` : ""}`}</span>
          </p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2 border-t border-border px-4 py-2.5 sm:hidden">
        <Button className="flex-1" onClick={onDuplicate} icon={<Copy size={14} />}>Duplicate</Button>
        <Button variant="danger-ghost" className="flex-1" onClick={onRemove} icon={<Trash2 size={14} />}>Remove</Button>
      </div>
    </div>
  );
}
