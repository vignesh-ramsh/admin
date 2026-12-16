import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Columns3, Eye, EyeOff, RotateCcw } from "lucide-react";
import type { SchemaField } from "@/api/types";
import { cn } from "../../lib/cn";
import { Button, IconButton } from "../../ui/Button";
import { Popover } from "../../ui/Popover";
import { TypeGlyph } from "./cells";

export interface ColumnState {
  order: string[];
  hidden: string[];
  widths: Record<string, number>;
}

export function ColumnsMenu({ all, state, onChange, onReset, compact, openState }: { all: SchemaField[]; state: ColumnState; onChange: (s: ColumnState) => void; onReset: () => void; compact?: boolean; /** Opened and closed from outside (the phone's "more" menu): no button of its own. */ openState?: [boolean, (v: boolean) => void] }) {
  const own = useState(false);
  const [open, setOpen] = openState ?? own;
  const btn = useRef<HTMLButtonElement>(null);
  const ordered = [...state.order.map((n) => all.find((f) => f.name === n)).filter(Boolean), ...all.filter((f) => !state.order.includes(f.name))] as SchemaField[];
  const hiddenCount = all.filter((f) => state.hidden.includes(f.name)).length;
  const move = (name: string, d: number) => {
    const names = ordered.map((f) => f.name);
    const i = names.indexOf(name);
    const j = i + d;
    if (j < 0 || j >= names.length) return;
    [names[i], names[j]] = [names[j], names[i]];
    onChange({ ...state, order: names });
  };
  const toggle = (name: string) => onChange({ ...state, hidden: state.hidden.includes(name) ? state.hidden.filter((h) => h !== name) : [...state.hidden, name] });
  return (
    <>
      {openState ? null : compact ? (
        <IconButton ref={btn} label="Columns" icon={<Columns3 size={15} />} onClick={() => setOpen(!open)} active={open} />
      ) : (
        <Button ref={btn} variant="ghost" icon={<Columns3 size={14} />} onClick={() => setOpen(!open)}>
          Columns{hiddenCount > 0 && <span className="text-text-faint">· {hiddenCount} hidden</span>}
        </Button>
      )}
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} placement="bottom-end" width={290} title="Columns">
        <div className="flex items-center justify-between px-3 pt-2.5 pb-1.5">
          <p className="text-[13px] font-semibold">Columns</p>
          <button type="button" onClick={onReset} className="flex items-center gap-1 text-[12.5px] text-text-faint hover:text-text"><RotateCcw size={12} /> Reset</button>
        </div>
        <ul className="max-h-[360px] overflow-y-auto px-1.5 pb-1.5">
          {ordered.map((f, i) => {
            const hidden = state.hidden.includes(f.name);
            return (
              <li key={f.name} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-hover">
                <button type="button" onClick={() => toggle(f.name)} aria-pressed={!hidden} aria-label={`${hidden ? "Show" : "Hide"} ${f.name}`} className={cn("flex h-7 w-7 items-center justify-center rounded", hidden ? "text-text-faint" : "text-text")}>
                  {hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <TypeGlyph type={f.type} />
                <span className={cn("min-w-0 flex-1 truncate font-mono text-[12.5px]", hidden && "text-text-faint line-through decoration-text-faint/40")}>{f.name}</span>
                <span className="flex opacity-0 group-hover:opacity-100 max-md:opacity-100">
                  <IconButton size="xs" label={`Move ${f.name} up`} icon={<ArrowUp size={12} />} disabled={i === 0} onClick={() => move(f.name, -1)} />
                  <IconButton size="xs" label={`Move ${f.name} down`} icon={<ArrowDown size={12} />} disabled={i === ordered.length - 1} onClick={() => move(f.name, 1)} />
                </span>
              </li>
            );
          })}
        </ul>
      </Popover>
    </>
  );
}
