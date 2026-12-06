# ARC Admin — UI prototype

A working, responsive redesign of the admin console. It goes deep on **Data Browser** and **Schema Builder**, and runs on the console's **real theme engine**: `admin/ui/src/theme/ThemeContext.tsx`, `color.ts` and `presets.ts` are imported as they are, not copied.

```bash
cd prototype/admin-ui
npm install
npm run dev        # http://localhost:5173
npm run build      # static build in dist/ (relative asset paths)
```

All data is sample data, held in memory. Schema drafts, views, pins, density and theme choice are kept in `localStorage`.

## What was holding the current UI back

The current console works and is consistent. It reads as "average" for a few concrete reasons:

- **Flat hierarchy.** Every surface has the same weight: a bordered box on a flat page. Nothing tells you where to look first.
- **Hidden state.** Filters live in a popover, and an active filter shows only as a tinted button. Sort is a split pill. You can't see the query you're looking at.
- **Modal-heavy editing.** Opening a row leaves the grid behind. Bulk actions appear only after you select rows. There's no inline cell editing and no keyboard path through the grid.
- **Schema edits are a leap of faith.** You edit fields as rows of inputs, save, then apply — without knowing what the migration will do to the rows already in the table.
- **Little DX surface.** No copyable API call for the query on screen, no JSON view of a row, no migrate command, no undo.

## What changed

### Shell
- A sidebar that collapses to a 60px rail (⌘B), and becomes a drawer below 768px. An environment marker (production · acme-hq) is always visible.
- **Command palette** (⌘K): fuzzy search over pages, every table, every schema file, actions and themes.
- `?` shows every shortcut. `G` then `D`/`S`/`O` jumps between pages.
- Breadcrumbs show the current table or schema file.

### Theme (same engine)
- The theme menu (`T`) previews a preset on hover or arrow key and commits it on click, through the engine's `previewPreset` and `setPresetName`.
- **Theme studio:** edit the 12 preset colours and the light/dark curve, and watch the whole app update live. It shows the derived accent and neutral ramps and WCAG contrast checks. Save with `addCustomPreset`, or **copy the preset as TypeScript** to paste into `BUILTIN_PRESETS`.
- On a first visit from a dark-mode OS, the app starts on Obsidian. After that, your own choice always wins.

### Data Browser
- **Table explorer:** search, filter by kind (all, parent, child, system), pin tables, groups per plugin with row counts, and a *draft* tag for tables that aren't migrated yet. `[` shows or hides it. Below 1024px it moves into a popover.
- **Saved views** per table, as tabs. Each table has built-in views, and you can save your own. A dot shows when the current query differs from the view, with Save and Reset.
- **The query is always visible:** search (`/`), filter chips (`F`) with type-aware operators (the same ops as `list_rows`), a sort chip, and Clear all.
- **Grid:**
  - Sticky header and sticky ID column; resizable columns (double-click a divider to reset).
  - Header menu: sort, filter by this column, hide.
  - Type-aware cells: pills, reference chips, money, relative times.
  - Compact or comfortable density; infinite scroll.
- **Keyboard grid:** arrows, Home/End, PageUp/PageDown; Enter opens the row; Space selects; F2 or start typing to edit in place; ⌘C copies a cell; Backspace clears it. Inline validation shows the error at the cell and shakes it.
- **Row panel:** docked beside the grid at ≥1280px, a sheet below that. J/K step through rows.
  - *Details:* grouped form with dirty markers and validation.
  - *Related:* child rows and inbound references, each opening a filtered table.
  - *History:* audit diffs.
  - *JSON:* the row, plus the `get_row` call.
  - ⌘S saves; Escape is guarded when you have unsaved changes.
- **Bulk bar** floats over the grid. Every edit and delete has an **Undo** toast.
- **Dialogs:**
  - *API:* the current query as `call("list_rows", …)`, cURL and Python.
  - *Export:* CSV or XLSX, choosing scope and columns.
  - *Import:* map columns, then validate, then commit — insert, update or upsert.
  - *Delete:* typing the table name is required at 25 or more rows.
- **Phones:** rows become cards; filters and menus become bottom sheets.

### Schema Builder
- **File explorer:** Schemas and Patches tabs, grouped by plugin, with status (*unsaved changes*, *not migrated*, *new*).
- **Drafts persist in the browser.** A half-built schema survives a reload or a page switch. Nothing reaches disk until you **Review & apply**.
- **Undo/redo** (⌘Z, ⇧⌘Z). Typing into one field is grouped into a single step.
- **Quick add:** `joined_on:date!; salary:decimal(12,2); level:select(Junior|Senior); manager:ref(Employee) unique`, with a live preview. Leave out the type and it's guessed from the name (`is_active` → Checkbox, `joined_on` → Date).
- **Field list:**
  - Drag to reorder or regroup. Groups collapse and can be renamed.
  - Badges show *new* and *edited* by stable field id.
  - Removed fields stay visible, struck through, with **Restore**.
  - Keys: ↑/↓, ⌥↑/↓ to move, ⌘D to duplicate, ⌫ to remove, Enter to open the inspector.
- **Inspector:** docked at ≥1280px, a sheet below that.
  - A categorised, searchable type picker, and length presets.
  - An options editor that shows **how many rows use each option**, and accepts a pasted list.
  - Decimal precision and scale with a max-value preview.
  - Reference target and "shown as".
  - Warnings when a rename or type change will affect existing data.
- **Indexes & constraints:** fields are picked as chips, in order, with auto-generated names. Indexes implied by Unique switches are listed.
- **Relations:** a diagram of what points at this table and what it points to; it stacks on narrow screens. Click any node to open it.
- **JSON:** the exact on-disk file, plus a diff against disk.
- **Live validation:** the same rules as the backend (field names, reserved names, select options and defaults, reference targets, child tables, the natural-key rule, indexes). A *problems* popover jumps you to the field.
- **Data-aware migration review:**
  - Every operation is listed with its impact on the rows already there: blanks that a new NOT NULL would hit, duplicates that a new UNIQUE would hit, values that won't parse after a type change, values too long after a length cut, rows using a removed option, and data lost when a column is dropped.
  - Apply is blocked while any operation would fail.
  - Destructive changes need the table name typed and a backup confirmed.
  - The **File diff** and **CLI** tabs show the change and give `arc pgdb migrate -p <plugin> -t <table>`.
- **New file:** schema or patch, with templates (Blank, Lookup, Person, Transaction) and a preview of the physical table name. **Rename** shows which tables and references it will move. **Delete** is blocked while other tables still reference the file.
- Applying a schema updates the Data Browser straight away; the two screens share one workspace.

### Responsive
Built for 360px phones up to wide desktops:

| Width | Layout |
| --- | --- |
| Below 640px | Bottom sheets, a card list, a full-screen palette, 16px inputs (so iOS doesn't zoom) |
| Below 768px | Sidebar becomes a drawer |
| Below 1024px | Explorers move into popovers |
| Below 1280px | Panels become sheets |

## How the engine is reused

`vite.config.ts` aliases `@engine` to `../../admin/ui/src`. The real `ThemeProvider`, `useTheme`, OKLCH ramp derivation and presets are imported from there.

One thing is stubbed: the engine's import of `../api/client` (`setMyTheme`) resolves to `src/stubs/client.ts`, so theme changes aren't sent to a server.

Tokens in `src/index.css` mirror the console's `@theme inline` block. The few additions (hover/selected surfaces, shadows, motion) are written only in terms of the engine's variables, so every preset, built-in or custom, themes the whole prototype.

## Layout

```
src/
  shell/         AppShell, CommandPalette, ThemeMenu, ThemeStudio, Shortcuts, nav
  ui/            Button, Badge, Inputs, Popover (sheet on phones), Dialog/Sheet, Tabs, Toast, Code
  pages/data/    DataBrowser, DataGrid, RowPanel, Filters, TableExplorer, Columns, DataDialogs, cells, model
  pages/schema/  SchemaBuilder, FieldList, Inspector, Panels (indexes, relations, JSON, review), Files, logic, rows
  pages/other/   Overview (Health), Placeholder
  data/          schemas (on-disk JSON shapes), db (seeded sample rows), workspace (shared state + routing)
  lib/           fieldTypes, format, hooks
```
