# ARC Admin — console UI

A working, responsive redesign of the whole admin console: Health, Data Browser, Schema Builder, Import/Export, Trash, Users, Roles, Sessions, Access Keys, File Manager, Jobs and Settings. It goes deepest on **Data Browser** and **Schema Builder**, and runs on the console's **real theme engine**: `admin/ui/src/theme/ThemeContext.tsx`, `color.ts` and `presets.ts` are imported as they are, not copied.

```bash
cd plugins/admin/admin/ui
yarn
yarn dev           # http://localhost:5173, proxies the API to the running gateway (see vite.config.ts)
yarn build         # static build in dist/, served by the gateway at /admin
```

Every page reads and writes the real API (`/api/v1/admin.*`, plus filer's `/files/upload`); nothing is sample data. Schema drafts, saved view choices, pins, density, tab choices and theme are kept in `localStorage`.
## What was holding the current UI back

The current console works and is consistent. It reads as "average" for a few concrete reasons:

- **Flat hierarchy.** Every surface has the same weight: a bordered box on a flat page. Nothing tells you where to look first.
- **Hidden state.** Filters live in a popover, and an active filter shows only as a tinted button. Sort is a split pill. You can't see the query you're looking at.
- **Clumsy row handling.** Bulk actions appear only after you select rows, and there's no keyboard path through the grid.
- **Schema edits are a leap of faith.** You edit fields as rows of inputs, save, then apply — without knowing what the migration will do to the rows already in the table.
- **Little DX surface.** No JSON view of a row, no migrate command, no undo.

## What changed

### Shell
- A sidebar that collapses to a 60px rail (⌘B), and becomes a drawer below 768px. An environment marker (production · acme-hq) is always visible.
- **Command palette** (⌘K): fuzzy search over pages, every table, every schema file, actions and themes.
- `?` shows every shortcut. `G` then a letter jumps between pages: `D` data, `S` schema, `O` health, `I` import/export, `U` users, `R` roles, `K` access keys, `F` files, `J` jobs. In a row pop-up: `E` edit, `M` maximize, `J`/`K` previous/next, ⌘S save.
- Sidebar badges are live: imports/exports in progress, failed job runs in the last 24 hours, infected uploads.
- Breadcrumbs show the current table or schema file.

### Theme (same engine)
- The theme menu (`T`) previews a preset on hover or arrow key and commits it on click, through the engine's `previewPreset` and `setPresetName`.
- **Theme studio:** edit the 12 preset colours and the light/dark curve, and watch the whole app update live. It shows the derived accent and neutral ramps and WCAG contrast checks. Save with `addCustomPreset`, or **copy the preset as TypeScript** to paste into `BUILTIN_PRESETS`.
- On a first visit from a dark-mode OS, the app starts on Ocean. After that, your own choice always wins.

### Data Browser
- **All tables:** the menu opens a list page like Users: search (`/`), kind pills, a plugin filter and pins. It keeps its search and filters for the browser tab.
- **An open table** has a ← button back to the list, and its name is a drop-down (`[`) holding the table explorer, to jump straight to another table.
- **Table explorer:** search, filter by kind (all, parent, child, system), pin tables, groups per plugin, and a *draft* tag for tables that aren't migrated yet. Row counts are not fetched per table (that costs the server a count on every table); the open table's count appears only in the footer ("Showing 50 of 248 rows").
- **Saved views** per table, as pills beside the search (tabs below 1024px). Each table has built-in views, and you can save your own. A dot shows when the current query differs from the view, with Save and Reset.
- **The query is always visible:** search (`/`), filter chips (`F`) with type-aware operators (the same ops as `list_rows`), a sort chip, and Clear all. The ⋮ beside the view chips makes a new view, or edits your own: a name, filters, and up to five sort columns in order.
- **Grid:**
  - Sticky header and sticky ID column; resizable columns (double-click a divider to reset).
  - Header menu: sort, filter by this column, hide.
  - Type-aware cells: pills, reference chips, money, relative times.
  - Compact or comfortable density; infinite scroll.
- **Toolbar:** **New row**, then a vertical ⋮ menu with Import CSV…, Export… and Schema (opens the table in Schema Builder).
- **Row-based grid:** clicking anywhere on a row opens it. No in-place cell editing. The checkbox only selects. Keys: ↑/↓ (⌘ to jump to the ends), Home/End, PageUp/PageDown, Enter opens, Space selects, ⌘C copies the row id.
- **Row pop-up:** a centred modal (full-screen on phones) with a **Maximize** button (`M`, remembered between visits). It opens read-only; **Edit** (`E`) turns it into the form, Save returns to the preview. New row opens straight into the form. J/K step through rows while previewing.
  - *Details:* read-only field grid (2 columns, 3 when maximized); in edit mode, a grouped form with dirty markers and validation.
  - *Related:* child rows and inbound references, each opening a filtered table.
  - *History:* audit diffs.
  - *JSON:* the row.
  - ⌘S saves; Escape and the backdrop are guarded while there are unsaved changes.
- **Bulk bar** floats over the grid. Every edit and delete has an **Undo** toast.
- **Dialogs:**
  - *Export:* CSV or XLSX, choosing scope and columns.
  - *Import:* map columns, then validate, then commit — insert, update or upsert.
  - *Delete:* typing the table name is required at 25 or more rows.
- **Phones:** rows become cards; filters and menus become bottom sheets.

### Schema Builder
- **All schema files:** the menu opens a list page with Schemas, Patches and Pending pills; files with something waiting come first. An open file has the same ← button and name drop-down (`[`) as a table. Its change count, problems and Discard sit at the end of the tabs row, with Review & apply in the header (a bar at the bottom below 1024px).
- **File explorer:** Schemas and Patches tabs, grouped by plugin, with status (*unsaved changes*, *not migrated*, *new*).
- **Drafts persist in the browser.** A half-built schema survives a reload or a page switch. Nothing reaches disk until you **Review & apply**.
- **Undo/redo** (⌘Z, ⇧⌘Z). Typing into one field is grouped into a single step.
- **Quick add:** `joined_on:date!; salary:decimal(12,2); level:select(Junior|Senior); manager:ref(Employee) unique`, with a live preview. Leave out the type and it's guessed from the name (`is_active` → Checkbox, `joined_on` → Date).
- **Field list:**
  - Drag to reorder or regroup. Groups collapse and can be renamed.
  - Badges show *new* and *edited* by stable field id.
  - Removed fields stay visible, struck through, with **Restore**.
  - Keys: ↑/↓, ⌥↑/↓ to move, ⌘D to duplicate, ⌫ to remove, Enter to open the inspector.
- **Inspector (field properties):** 420px wide, docked at ≥1280px, a pop-up below that.
  - A categorised, searchable type picker, and length presets (20, 60, 140, 255). New short-text fields default to a max length of **20**; Email (254) and Phone (32) keep their own.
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

### The other pages

Every page uses one list kit (`pages/kit.tsx`): a page frame, toolbar with search (`/`) and filter pills that carry counts, a sortable table that turns into cards on phones, a fixed bulk bar, detail pop-ups (centred, with Maximize; there are no side drawers), and confirmations that ask you to type a name only when the action is risky. Fields and rules follow the real admin API.

- **Health** is a system view for administrators: overall status, version, environment, uptime and nodes; then each core service (database, API server, background workers, scheduler, file storage, antivirus) with its status, detail and response time; then one card per registered plugin. **Each plugin decides what its card shows**: it reports its own checks and metrics (the `{}` button shows the raw report), and a plugin that declares none says so. No table row counts are shown. The figures are sample reports.
- **Import / Export.** Running jobs advance live with progress bars. Filter by status or direction. A job's pop-up shows the per-row errors (expand the raw row, copy them as CSV), the column mapping or export filters, and "Run again". Starting an import or export in Data Browser files a job here, and the toast links to it.
- **Trash.** Rows from every table, grouped by day, each with its purge countdown. Before restoring, it checks what would break: a unique value since reused by a live row, or a reference to a row that's gone (offering "Restore both" when that row is also in Trash). Bulk restore runs in dependency order. Deleting in Data Browser lands here, and Undo there respects a restore made here.
- **Users.** Search, status and role filters, bulk activate/deactivate/sign out. The user pop-up has Profile (max sessions, allowed IP/CIDR chips, unlock, reset password), Roles (you can't drop your own Superuser), Sessions and Access keys. "Add user" validates the email, generates a password and ends on a copyable summary.
- **Roles.** Cards with member avatars. A role's pop-up edits its description and members (with undo) and lists the keys scoped to it. Deleting a role in use asks for its name and strips it from users and key scopes.
- **Sessions.** Active, expired and revoked, by browser or API client, with "online now", "this browser" and an optional group-by-user view with "sign out everywhere".
- **Access keys.** Keys show prefix, owner, scopes, last use and expiry (keys that never expire are flagged). Create and rotate pick scopes from the owner's own roles (never Superuser), then reveal the key once, masked, with a copyable `ARC_API_KEY=` line and an "I've stored it" check. Revoking a key used in the last day asks for its label.
- **File Manager.**
  - *Files:* grid or list view, type, access and scan filters. Each file's pop-up shows a preview, the rows that use it, its storage key and checksum, and signed links for private files.
  - *Uploads:* drag and drop, checked against the size and type limits, then scanned.
  - *Storage:* local, S3 and Crate backends, each with usage, a connection test, secrets referenced by setting name, and a default switch. A storage still holding files can't be deleted.
  - *Settings:* antivirus, upload limits, allowed types, retention. These are the same `filer_*` keys the Settings page lists, kept in sync both ways.
- **Jobs.** Stat tiles cover the last 24 hours. Scheduled tasks show their cron in plain English, the next run in UTC and a strip of recent runs. A task's pop-up lists the next five runs and a duration chart. The execution log filters by result, task, trigger and worker, and each run's pop-up shows the traceback. "Run now", "Run a task" and a **cron helper** let you test an expression against its next runs.
- **Settings.** "Your appearance" picks a theme preset and opens the theme studio. Below it, every runtime setting by module, filterable to Changed or Server-only:
  - Each row shows the value in its unit, with a readable form ("72 hours = 3 days") and the default when changed. Booleans toggle in place, with undo.
  - The edit pop-up validates by type, offers "Use default", and records a note on *why* a setting has its value.
  - Server-only and secret settings show the exact `arc settings set` command instead of an input.

### Responsive
Built for 360px phones up to wide desktops:

| Width | Layout |
| --- | --- |
| Below 640px | Bottom sheets, a card list, a full-screen palette, 16px inputs (so iOS doesn't zoom) |
| Below 768px | Sidebar becomes a drawer |
| Below 1024px | Data Browser and Schema Builder use full-width rows instead of cards, with Review & apply in a bar at the bottom |
| Below 1280px | Schema inspector becomes a pop-up |

## How the engine is reused

`vite.config.ts` aliases `@engine` to `../../admin/ui/src`. The real `ThemeProvider`, `useTheme`, OKLCH ramp derivation and presets are imported from there.

One thing is stubbed: the engine's import of `../api/client` (`setMyTheme`) resolves to `src/stubs/client.ts`, so theme changes aren't sent to a server.

Tokens in `src/index.css` mirror the console's `@theme inline` block. The few additions (hover/selected surfaces, shadows, motion) are written only in terms of the engine's variables, so every preset, built-in or custom, themes the whole prototype.

## Layout

```
src/
  shell/         AppShell, CommandPalette, ThemeMenu, ThemeStudio, Shortcuts, nav
  ui/            Button, Badge, Inputs, Popover (sheet on phones), Dialog/Sheet, Tabs, Toast, Code
  pages/data/    DataBrowser, TableList, DataGrid, RowPanel, Filters, TableExplorer, Columns, DataDialogs, cells, model
  pages/schema/  SchemaBuilder, FileList, FieldList, Inspector, Panels (indexes, relations, JSON, review), Files, logic, rows
  pages/kit.tsx  Shared list-page kit: PageFrame, Toolbar, FilterPills, DataTable, BulkBar, SheetFrame, Confirm…
  pages/ItemHeader.tsx  Header of an open table or file: back button, name drop-down, actions
  pages/other/   Overview (Health)
  pages/datajobs/ Import / Export
  pages/trash/   Trash
  pages/access/  Users, Roles, Sessions, AccessKeys, common (password, chips, role pills)
  pages/system/  Files, Jobs, Settings, cron (parser, next runs, plain-English schedules)
  api/           client (cookie session, CSRF, ETag cache), endpoints, query keys, types, errors, upload
  data/          per-page hooks and helpers (users, jobs, files, settings, dataJobs…), workspace (shared state + routing),
                 admin (a tiny store and the page-to-page focus hand-off)
  lib/           fieldTypes, format, hooks
```
