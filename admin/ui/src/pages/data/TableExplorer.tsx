import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, Lock, Rows3, Table2 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../../ui/Button";
import { SearchInput } from "../../ui/Inputs";
import type { TableListItem as TableInfo } from "../../data/tables";
import { inScope, matchesTable, type Scope } from "./TableList";

export function TableExplorer({ tables, active, onSelect, onAll, autoFocus }: { tables: TableInfo[]; active: string | null; onSelect: (t: string) => void; /** To the full list. */ onAll: () => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const filtered = useMemo(() => {
    return tables.filter((x) => inScope(x, scope) && matchesTable(x, q));
  }, [tables, q, scope]);
  const groups = useMemo(() => {
    const m = new Map<string, TableInfo[]>();
    for (const t of filtered) {
      if (!m.has(t.plugin)) m.set(t.plugin, []);
      m.get(t.plugin)!.push(t);
    }
    return [...m.entries()];
  }, [filtered]);

  const item = (t: TableInfo) => {
    const on = t.table === active;
    return (
      <div key={t.table}>
        <button
          type="button"
          onClick={() => onSelect(t.table)}
          aria-current={on ? "true" : undefined}
          className={cn("flex h-8 w-full items-center gap-2 rounded-md pl-2 pr-1.5 text-left text-[13px] max-lg:h-10", on ? "bg-selected text-text" : "text-text-muted hover:bg-hover hover:text-text")}
        >
          {t.child ? <Rows3 size={14} className="shrink-0 text-text-faint" /> : t.system ? <Lock size={13} className="shrink-0 text-text-faint" /> : <Table2 size={14} className={cn("shrink-0", on ? "text-accent-700 dark:text-accent-300" : "text-text-faint")} />}
          <span className="min-w-0 flex-1 truncate" title={t.table}>{t.stem}</span>
          {!t.applied ? <span className="shrink-0 rounded bg-warning-bg px-1 text-[11px] font-medium text-warning">draft</span> : null}
        </button>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <p className="flex-1 text-[13px] font-semibold">Tables <span className="font-normal text-text-faint">{tables.length}</span></p>
      </div>
      <div className="px-3">
        <SearchInput value={q} onChange={setQ} placeholder="Find a table…" autoFocus={autoFocus} onKeyDown={(e) => { if (e.key === "Enter" && q && filtered[0]) onSelect(filtered[0].table); }} />
        <div className="mt-2 flex gap-1" role="radiogroup" aria-label="Table type">
          {(["all", "parent", "child", "system"] as Scope[]).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={scope === s} onClick={() => setScope(s)} className={cn("h-6 rounded-md px-2 text-[12px] font-medium capitalize max-lg:h-8", scope === s ? "bg-active text-text" : "text-text-faint hover:text-text")}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="scrollbar-thin mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.map(([plugin, ts]) => {
          const isClosed = closed.has(plugin) && !q;
          return (
            <div key={plugin} className="mb-1">
              <button type="button" onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(plugin)) n.delete(plugin); else n.add(plugin); return n; })} aria-expanded={!isClosed} className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-[12px] font-medium text-text-faint hover:text-text">
                <ChevronDown size={12} className={cn("transition-transform", isClosed && "-rotate-90")} />
                {plugin}
                <span className="ml-auto font-normal">{ts.length}</span>
              </button>
              {!isClosed && ts.map((t) => item(t))}
            </div>
          );
        })}
        {groups.length === 0 && <p className="px-2 py-6 text-center text-[13px] text-text-faint">{q ? <>No table matches “{q}”.</> : "No tables yet."}</p>}
      </div>
      <div className="flex shrink-0 justify-end border-t border-border p-2"><Button size="xs" variant="ghost" onClick={onAll}>See all tables <ArrowRight size={13} /></Button></div>
    </div>
  );
}
