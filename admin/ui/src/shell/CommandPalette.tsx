import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, CornerDownLeft, Database, FileCode2, FilePlus2, HelpCircle, Moon, PanelLeft, Palette, Plus, Search, Sun, Table2 } from "lucide-react";
import { useTheme } from "@/theme/ThemeContext";
import { cn } from "../lib/cn";
import { useWorkspace, fileKey } from "../data/workspace";
import { tableName, useSchemaWorkspace } from "../data/schemaFiles";
import { ALL_NAV } from "./nav";
import { Kbd } from "../ui/Button";

interface Cmd {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  kbd?: string;
  keywords?: string;
  run: () => void;
}

/** Subsequence match with bonuses for word starts and contiguity. */
function score(q: string, text: string): number {
  if (!q) return 1;
  const t = text.toLowerCase();
  const i0 = t.indexOf(q);
  if (i0 !== -1) return 100 - i0 + (i0 === 0 || /[\s_/.-]/.test(t[i0 - 1]) ? 50 : 0);
  let ti = 0;
  let s = 0;
  for (const ch of q) {
    const f = t.indexOf(ch, ti);
    if (f === -1) return 0;
    s += f === ti ? 3 : 1;
    ti = f + 1;
  }
  return s;
}

export function CommandPalette({ onClose, onTheme, onHelp, onToggleRail }: { onClose: () => void; onTheme: () => void; onHelp: () => void; onToggleRail: () => void }) {
  const { go, openTable, openSchema, dataTable } = useWorkspace();
  const { files } = useSchemaWorkspace();
  const { presets, setPresetName, presetName } = useTheme();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const all: Cmd[] = useMemo(() => {
    const schemas = files.filter((f) => f.kind === "schemas");
    return [
      ...ALL_NAV.map((n) => ({ id: `nav-${n.page}`, group: "Go to", label: n.label, icon: <n.icon size={15} />, kbd: n.shortcut, run: () => go(n.page) })),
      ...schemas.map((s) => ({
        id: `tbl-${s.plugin}-${s.name}`,
        group: "Tables",
        label: tableName(s),
        hint: s.plugin,
        icon: <Table2 size={15} />,
        keywords: `${s.name} data rows browse`,
        run: () => openTable(tableName(s)),
      })),
      ...files.map((s) => ({
        id: `sch-${fileKey(s)}`,
        group: "Schema files",
        label: `${s.name}.json`,
        hint: `${s.plugin} · ${s.kind === "patches" ? "patch" : "schema"}`,
        icon: <FileCode2 size={15} />,
        keywords: "schema builder edit fields",
        run: () => openSchema(fileKey(s)),
      })),
      { id: "new-row", group: "Actions", label: `New row in ${dataTable ?? "table"}`, icon: <Plus size={15} />, kbd: "N", keywords: "create insert add", run: () => { if (dataTable) openTable(dataTable, "new"); else go("data"); } },
      { id: "new-schema", group: "Actions", label: "New schema", icon: <FilePlus2 size={15} />, keywords: "create table", run: () => openSchema("new") },
      { id: "theme-studio", group: "Actions", label: "Open theme studio", icon: <Palette size={15} />, keywords: "colors customize", run: onTheme },
      { id: "rail", group: "Actions", label: "Toggle sidebar", icon: <PanelLeft size={15} />, kbd: "⌘B", run: onToggleRail },
      { id: "help", group: "Actions", label: "Keyboard shortcuts", icon: <HelpCircle size={15} />, kbd: "?", run: onHelp },
      ...presets.map((p) => ({
        id: `theme-${p.name}`,
        group: "Theme",
        label: `Switch theme to ${p.name}`,
        hint: p.name === presetName ? "current" : undefined,
        icon: p.appearance === "dark" ? <Moon size={15} /> : <Sun size={15} />,
        keywords: "theme appearance dark light",
        run: () => setPresetName(p.name),
      })),
    ];
  }, [files, go, openTable, openSchema, dataTable, presets, presetName, setPresetName, onTheme, onHelp, onToggleRail]);

  const results = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return all.filter((c) => c.group === "Go to" || c.group === "Actions" || (c.group === "Tables" && ["employee", "leave_request", "deal", "customer"].includes(c.label)));
    return all
      .map((c) => ({ c, s: Math.max(score(query, c.label), score(query, `${c.hint ?? ""} ${c.keywords ?? ""}`) * 0.6) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.c);
  }, [q, all]);

  const grouped = useMemo(() => {
    const order: string[] = [];
    const m = new Map<string, Cmd[]>();
    for (const r of results) {
      if (!m.has(r.group)) {
        m.set(r.group, []);
        order.push(r.group);
      }
      m.get(r.group)!.push(r);
    }
    return order.map((g) => ({ group: g, items: m.get(g)! }));
  }, [results]);
  const flat = grouped.flatMap((g) => g.items);

  useEffect(() => setIdx(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [idx]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [onClose]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  let i = -1;
  return createPortal(
    <div className="fixed inset-0 z-[95] flex items-start justify-center p-3 pt-[min(14vh,120px)] max-sm:p-0">
      <div className="absolute inset-0 animate-fade-in bg-overlay backdrop-blur-[2px]" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="relative flex max-h-[min(560px,80dvh)] w-full max-w-[620px] animate-pop-in flex-col overflow-hidden rounded-2xl bg-surface shadow-float max-sm:h-dvh max-sm:max-h-none max-sm:rounded-none">
        <div className="flex items-center gap-2.5 border-b border-border px-4">
          <Search size={17} className="shrink-0 text-text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((x) => Math.min(flat.length - 1, x + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setIdx((x) => Math.max(0, x - 1)); }
              if (e.key === "Enter") { e.preventDefault(); run(flat[idx]); }
            }}
            placeholder="Search tables, schema files, actions, themes…"
            aria-label="Search commands"
            className="h-14 min-w-0 flex-1 bg-transparent text-[16px] text-text outline-none placeholder:text-text-faint"
          />
          <button type="button" onClick={onClose} className="rounded-md px-1.5 text-[12px] text-text-faint hover:text-text sm:hidden">Close</button>
          <Kbd className="max-sm:hidden">Esc</Kbd>
        </div>
        <div ref={listRef} className="scrollbar-thin flex-1 overflow-y-auto p-2">
          {flat.length === 0 && (
            <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
              <Database size={22} className="text-text-faint" />
              <p className="text-[14px] font-medium">Nothing matches “{q}”</p>
              <p className="text-[13px] text-text-faint">Try a table name like employee, or an action like “new schema”.</p>
            </div>
          )}
          {grouped.map((g) => (
            <div key={g.group} className="mb-1">
              <p className="px-2 pt-2 pb-1 text-[12px] font-medium text-text-faint">{g.group}</p>
              {g.items.map((c) => {
                i += 1;
                const me = i;
                return (
                  <button
                    key={c.id}
                    data-i={me}
                    type="button"
                    onMouseMove={() => setIdx(me)}
                    onClick={() => run(c)}
                    className={cn("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13.5px] max-sm:py-3", me === idx ? "bg-selected text-text" : "text-text-muted")}
                  >
                    <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border", me === idx ? "bg-surface text-accent-700 dark:text-accent-300" : "bg-sunken text-text-faint")}>{c.icon}</span>
                    <span className={cn("min-w-0 flex-1 truncate", c.group === "Tables" && "font-mono text-[13px]")}>{c.label}</span>
                    {c.hint && <span className="shrink-0 text-[12px] text-text-faint">{c.hint}</span>}
                    {c.kbd && <span className="shrink-0 text-[11.5px] text-text-faint max-sm:hidden">{c.kbd}</span>}
                    {me === idx && <ArrowRight size={14} className="shrink-0 text-text-faint max-sm:hidden" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-4 border-t border-border bg-sunken px-4 py-2 text-[12px] text-text-faint max-sm:hidden">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
          <span className="flex items-center gap-1"><Kbd><CornerDownLeft size={10} /></Kbd> open</span>
          <span className="ml-auto">{flat.length} results</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
