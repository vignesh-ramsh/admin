import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bookmark, Plus, Search, X } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { isNumeric, isTemporal, isTextual, typeMeta } from "../../lib/fieldTypes";
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { Field, Input, Select } from "../../ui/Inputs";
import { Segmented } from "../../ui/Tabs";
import { AddFilter, FilterChip } from "./Filters";
import { isComplete, MAX_SORTS, type Query, type Sort } from "./model";

/** What the two directions mean for a column, in words a person would use. */
function directions(f: SchemaField | undefined): [string, string] {
  if (f && isTemporal(f.type)) return ["Oldest first", "Newest first"];
  if (f && isNumeric(f.type)) return ["Low to high", "High to low"];
  if (f?.type === "BOOLEAN") return ["No first", "Yes first"];
  if (f && isTextual(f.type)) return ["A to Z", "Z to A"];
  return ["Ascending", "Descending"];
}

const UNSORTABLE = ["TABLE", "JSON", "FILE", "MULTIFILE"];

/** Creates a saved view, or edits one: its name, its filters, and the columns its rows are sorted by, in order. */
export function ViewDialog({ table, fields, initial, busy, onClose, onSave }: {
  table: string;
  fields: SchemaField[];
  /** What the form starts with; `editing` is an existing view of the caller's own. */
  initial: { name: string; shared: boolean; query: Query; editing: boolean };
  busy: boolean;
  onClose: () => void;
  onSave: (v: { name: string; shared: boolean; query: Query }) => void;
}) {
  const [name, setName] = useState(initial.name);
  const [shared, setShared] = useState(initial.shared);
  const [query, setQuery] = useState<Query>(initial.query);
  const [filterOpen, setFilterOpen] = useState(false);
  const filterBtn = useRef<HTMLButtonElement>(null);

  const { conditions, sort } = query;
  const setSort = (s: Sort[]) => setQuery({ ...query, sort: s });
  const sortable = fields.filter((f) => !UNSORTABLE.includes(f.type));
  const unused = sortable.filter((f) => !sort.some((s) => s.field === f.name));
  // The server takes one filter per column, so a column that has one is not offered again ("between" covers a range).
  const filterable = fields.filter((f) => !conditions.some((c) => c.field === f.name));
  const unfinished = conditions.some((c) => !isComplete(c));
  const canSave = !busy && !!name.trim() && !unfinished;
  const save = () => { if (canSave) onSave({ name: name.trim(), shared, query }); };
  const move = (i: number, d: -1 | 1) => {
    const next = [...sort];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setSort(next);
  };

  return (
    <Dialog
      title={initial.editing ? "Edit view" : "New view"}
      description={<>A name for a set of filters and a sort order on <span className="font-mono">{table}</span>.</>}
      icon={<Bookmark size={16} />}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canSave} onClick={save}>{initial.editing ? "Save view" : "Create view"}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label="Name" htmlFor="view-dialog-name">
          <Input id="view-dialog-name" autoFocus value={name} maxLength={80} placeholder="e.g. Pune engineering" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
        </Field>

        <section aria-label="Filters" className="flex flex-col gap-2">
          <div>
            <h3 className="text-[13px] font-medium">Filters</h3>
            <p className="text-[12.5px] text-text-faint">{conditions.length ? "A row is shown when it matches all of these." : "No filters yet: every row is shown."}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {query.search && (
              <span className="flex h-8 max-w-full items-center gap-1.5 rounded-md border border-accent-500/50 bg-selected pl-2 text-[13px] max-sm:h-10">
                <Search size={12} className="shrink-0 text-text-faint" />
                <span className="truncate">“{query.search}”</span>
                <button type="button" aria-label="Remove the search" onClick={() => setQuery({ ...query, search: "" })} className="flex h-full w-7 shrink-0 items-center justify-center text-text-faint hover:text-text"><X size={13} /></button>
              </span>
            )}
            {conditions.map((c) => (
              <FilterChip
                key={c.id}
                field={fields.find((f) => f.name === c.field)}
                cond={c}
                onChange={(n) => setQuery({ ...query, conditions: conditions.map((x) => (x.id === c.id ? n : x)) })}
                onRemove={() => setQuery({ ...query, conditions: conditions.filter((x) => x.id !== c.id) })}
              />
            ))}
            <AddFilter label="Add filter" fields={filterable} btnRef={filterBtn} open={filterOpen} setOpen={setFilterOpen} onAdd={(c) => setQuery({ ...query, conditions: [...conditions, c] })} />
          </div>
          {unfinished && <p className="text-[12.5px] text-warning">Give the dashed filter a value, or remove it.</p>}
        </section>

        <section aria-label="Sort order" className="flex flex-col gap-2">
          <div>
            <h3 className="text-[13px] font-medium">Sort order</h3>
            <p className="text-[12.5px] text-text-faint">{sort.length > 1 ? "Rows with the same value in one column are sorted by the next." : sort.length ? "Add another column to sort rows that have the same value." : "No sort yet: rows are in the order they were added."}</p>
          </div>
          {sort.length > 0 && (
            <ol className="flex flex-col gap-1.5">
              {sort.map((s, i) => {
                const f = fields.find((x) => x.name === s.field);
                const [asc, desc] = directions(f);
                return (
                  <li key={s.field} className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border p-1.5 sm:flex-nowrap">
                    <span className="w-5 shrink-0 text-center text-[12.5px] text-text-faint tnum">{i + 1}</span>
                    <Select aria-label={`Sort column ${i + 1}`} className="min-w-0 flex-1" value={s.field} onChange={(e) => setSort(sort.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}>
                      {!sortable.some((x) => x.name === s.field) && <option value={s.field}>{s.field}</option>}
                      {sortable.filter((x) => x.name === s.field || unused.includes(x)).map((x) => <option key={x.name} value={x.name}>{x.name} · {typeMeta(x.type).label}</option>)}
                    </Select>
                    <div className="flex items-center gap-0.5 max-sm:w-full max-sm:pl-6">
                      <div className="mr-auto sm:mr-1">
                        <Segmented label={`Direction for ${s.field}`} value={s.desc ? "desc" : "asc"} onChange={(v) => setSort(sort.map((x, j) => (j === i ? { ...x, desc: v === "desc" } : x)))} items={[{ value: "asc", label: asc }, { value: "desc", label: desc }]} />
                      </div>
                      <IconButton size="xs" label={`Move ${s.field} up`} icon={<ArrowUp size={14} />} disabled={i === 0} onClick={() => move(i, -1)} />
                      <IconButton size="xs" label={`Move ${s.field} down`} icon={<ArrowDown size={14} />} disabled={i === sort.length - 1} onClick={() => move(i, 1)} />
                      <IconButton size="xs" label={`Stop sorting by ${s.field}`} icon={<X size={14} />} onClick={() => setSort(sort.filter((_, j) => j !== i))} />
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {sort.length < MAX_SORTS && unused.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} className="self-start border border-dashed border-border-strong" onClick={() => setSort([...sort, { field: unused[0].name, desc: false }])}>Add sort column</Button>
          )}
        </section>

        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} className="accent-[var(--accent-action)]" />
          Share with every administrator
          <span className="text-text-faint">{shared ? "Only you can change it." : "Only you see it."}</span>
        </label>
      </div>
    </Dialog>
  );
}
