import type { LayoutBreak, LayoutEntry } from "@/api/types";

/* How a table's fields are laid out in Row Details: tabs, sections (cards) and columns, built from the
   layout breaks between the fields of its schema file. The server checks the same rules on save
   (pgdb.model._split_layout); the Schema Builder and the Row Details pop-up both read this one module. */

export const BREAK_KINDS = ["tab", "section", "column"] as const;
export type BreakKind = (typeof BREAK_KINDS)[number];
/** Per section, as pgdb.model.MAX_COLUMN_BREAKS_PER_SECTION: so at most 4 columns. */
export const MAX_COLUMN_BREAKS = 3;
export const MAX_BREAK_LABEL = 60;
/** The tab that holds the fields above the first tab break. */
export const FIRST_TAB = "Details";

export const isBreak = (e: unknown): e is LayoutBreak => !!e && typeof e === "object" && "break" in e;

/** The tab that holds the fields of patches that declare no tab break of their own. */
export const ADDONS_TAB = "Addons";

export interface LaidSection {
  /** The plugin whose patch added this section's fields; none for the table's own. */
  plugin?: string;
  label: string;
  collapsed: boolean;
  /** Field names, one list per column. */
  columns: string[][];
  /** Position of its section break in the entries, or -1 for an implied one. */
  at: number;
}
export interface LaidTab {
  /** The plugin whose patch declared this tab; none for the table's own. */
  plugin?: string;
  label: string;
  sections: LaidSection[];
  at: number;
}
export interface LayoutProblem {
  level: "error" | "warning";
  message: string;
  /** Entry to select to fix it, or -1. */
  at: number;
}

/** Tabs → sections → columns; sections and tabs left without fields are dropped from `tabs` (and reported). */
export function computeLayout(entries: LayoutEntry[]): { tabs: LaidTab[]; problems: LayoutProblem[] } {
  const tabs: LaidTab[] = [];
  const problems: LayoutProblem[] = [];
  let tab: LaidTab | null = null;
  let sec: LaidSection | null = null;
  let columnBreaks = 0;
  const openTab = (label: string, at: number) => {
    tab = { label, sections: [], at };
    tabs.push(tab);
    sec = null;
    columnBreaks = 0;
  };
  const openSection = (label: string, collapsed: boolean, at: number) => {
    if (!tab) openTab(FIRST_TAB, -1);
    sec = { label, collapsed, columns: [[]], at };
    tab!.sections.push(sec);
    columnBreaks = 0;
  };
  const seenTabs = new Set<string>();
  entries.forEach((e, i) => {
    if (!isBreak(e)) {
      if (!sec) openSection("", false, -1);
      sec!.columns[sec!.columns.length - 1].push(e.field);
      return;
    }
    const label = (e.label ?? "").trim();
    if (e.break !== "column" && label.length > MAX_BREAK_LABEL) problems.push({ level: "error", message: `A label can be at most ${MAX_BREAK_LABEL} characters.`, at: i });
    if (e.break === "tab") {
      if (!label) problems.push({ level: "error", message: "A tab break needs a label.", at: i });
      else if (seenTabs.has(label.toLowerCase())) problems.push({ level: "error", message: `Two tabs are called "${label}".`, at: i });
      seenTabs.add(label.toLowerCase());
      openTab(label, i);
    } else if (e.break === "section") {
      openSection(label, !!e.collapsed, i);
    } else {
      if (!sec) openSection("", false, -1);
      columnBreaks += 1;
      if (columnBreaks > MAX_COLUMN_BREAKS) problems.push({ level: "error", message: `At most ${MAX_COLUMN_BREAKS} column breaks in one section.`, at: i });
      const cols = sec!.columns;
      if (!cols[cols.length - 1].length) problems.push({ level: "warning", message: "This column break has no fields before it in its section, so it does nothing.", at: i });
      else cols.push([]);
    }
  });
  for (const t of tabs) {
    for (const s of t.sections) {
      if (s.columns.length > 1 && !s.columns[s.columns.length - 1].length) {
        s.columns.pop();
        problems.push({ level: "warning", message: `Nothing follows the last column break of ${s.label ? `"${s.label}"` : "a section"}.`, at: s.at });
      }
      if (!s.columns.flat().length && s.at >= 0) problems.push({ level: "warning", message: `Section "${s.label || "untitled"}" has no fields, so it is not shown.`, at: s.at });
    }
    if (!t.sections.some((s) => s.columns.flat().length)) problems.push({ level: "error", message: `Tab "${t.label}" has no fields.`, at: t.at });
  }
  const shown = tabs.map((t) => ({ ...t, sections: t.sections.filter((s) => s.columns.flat().length) })).filter((t) => t.sections.length);
  return { tabs: shown, problems };
}

/** What one plugin's patch adds to a table: the fields it declares and its own layout breaks. */
export interface PatchLayout {
  plugin: string;
  fields: string[];
  layout: LayoutEntry[];
}

/** One patch laid out. Fields under one of its tab breaks go in that tab (the plugin's own); the fields above its
 *  first tab break, or all of them when it has none, go in the shared Addons tab, one section per plugin unless
 *  the patch names its own sections. */
function layPatch(p: PatchLayout): { addons: LaidSection[]; tabs: LaidTab[] } {
  const known = new Set(p.fields);
  const { tabs } = computeLayout(p.layout.filter((e) => isBreak(e) || known.has(e.field)));
  const placed = new Set(tabs.flatMap((t) => t.sections.flatMap((s) => s.columns.flat())));
  const rest = p.fields.filter((n) => !placed.has(n));
  const addons: LaidSection[] = [];
  const own: LaidTab[] = [];
  for (const t of tabs) {
    const sections = t.sections.map((s) => ({ ...s, label: s.label || p.plugin, plugin: p.plugin }));
    if (t.at < 0) addons.push(...sections);
    else own.push({ ...t, sections, plugin: p.plugin });
  }
  if (rest.length) addons.push({ label: p.plugin, collapsed: false, columns: [rest], at: -1, plugin: p.plugin });
  return { addons, tabs: own };
}

/** The tabs patches add after the table's own: each patch's own tabs, in plugin order (a tab with the same label as an
 *  earlier one, the table's own included, joins it), then the Addons tab last. */
export function addPatchTabs(tabs: LaidTab[], patches: PatchLayout[]): LaidTab[] {
  const byLabel = new Map(tabs.map((t) => [t.label.toLowerCase(), t]));
  const addons: LaidSection[] = [];
  for (const p of [...patches].sort((a, b) => a.plugin.localeCompare(b.plugin))) {
    const laid = layPatch(p);
    addons.push(...laid.addons);
    for (const t of laid.tabs) {
      const hit = byLabel.get(t.label.toLowerCase());
      if (hit) hit.sections.push(...t.sections);
      else {
        tabs.push(t);
        byLabel.set(t.label.toLowerCase(), t);
      }
    }
  }
  if (addons.length) {
    const hit = byLabel.get(ADDONS_TAB.toLowerCase());
    if (hit) hit.sections.push(...addons);
    else tabs.push({ label: ADDONS_TAB, sections: addons, at: -1 });
  }
  return tabs;
}

/** A table's layout for Row Details: its own breaks, or (a schema without any) one section per legacy
 *  `group`, the way the pop-up looked before breaks. Fields the layout does not name go in a last section of the
 *  first tab, so none is ever hidden. A patch's fields are laid out by that patch's own breaks, after the table's
 *  own tabs (addPatchTabs). */
export function rowLayout(fields: { name: string; group?: string | null }[], layout: LayoutEntry[] | undefined, patches: PatchLayout[] = []): LaidTab[] {
  const patched = new Set(patches.flatMap((p) => p.fields));
  const names = new Set(fields.map((f) => f.name));
  const mine = patches.map((p) => ({ ...p, fields: p.fields.filter((n) => names.has(n)) })).filter((p) => p.fields.length);
  fields = fields.filter((f) => !patched.has(f.name));
  let entries: LayoutEntry[];
  if (layout?.length) {
    entries = layout;
  } else {
    entries = [];
    let prev: string | undefined;
    for (const f of fields) {
      const g = f.group || "General";
      if (g !== prev) entries.push({ break: "section", label: g });
      entries.push({ field: f.name });
      prev = g;
    }
  }
  const known = new Set(fields.map((f) => f.name));
  const { tabs } = computeLayout(entries.filter((e) => isBreak(e) || known.has(e.field)));
  const placed = new Set(tabs.flatMap((t) => t.sections.flatMap((s) => s.columns.flat())));
  const rest = fields.filter((f) => !placed.has(f.name)).map((f) => f.name);
  if (rest.length) {
    const more: LaidSection = { label: "More fields", collapsed: false, columns: [rest], at: -1 };
    if (tabs.length) tabs[0].sections.push(more);
    else tabs.push({ label: FIRST_TAB, sections: [more], at: -1 });
  }
  return addPatchTabs(tabs, mine);
}
