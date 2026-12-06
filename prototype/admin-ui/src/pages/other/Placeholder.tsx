import { ArrowRight, Database, FileCode2 } from "lucide-react";
import type { Page } from "../../data/workspace";
import { useWorkspace } from "../../data/workspace";
import { navItem } from "../../shell/nav";
import { usePageCrumb } from "../../shell/crumbs";
import { Button } from "../../ui/Button";

const ABOUT: Partial<Record<Page, { what: string; table?: string }>> = {
  "data-jobs": { what: "Imports and exports run as background jobs here, with progress, row-level errors and a downloadable report." },
  trash: { what: "Deleted rows land here for 30 days. Restore them one at a time or in bulk, or empty the trash for a table." },
  users: { what: "Invite people, reset passwords, and assign roles. The rows themselves live in authn's _users table.", table: "_users" },
  roles: { what: "Roles bundle table-level read, write and delete permissions.", table: "_roles" },
  sessions: { what: "Every signed-in browser and API client, with where and when it was last seen. Revoke one or all.", table: "_sessions" },
  "access-keys": { what: "Long-lived keys for scripts and CI, scoped to a role, with last-used times." },
  files: { what: "Everything uploaded through File and Multi-file fields, with previews and where each file is used.", table: "_files" },
  jobs: { what: "Scheduled and queued background work across plugins, with logs and retry." },
  settings: { what: "Instance name, environment banner, sign-in policy, and your own theme and shortcuts." },
};

export function Placeholder({ page }: { page: Page }) {
  const { go, openTable } = useWorkspace();
  const item = navItem(page);
  const about = ABOUT[page];
  usePageCrumb(null, []);
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-selected text-accent-700 dark:text-accent-300"><item.icon size={22} /></span>
        <h1 className="text-[18px] font-semibold">{item.label}</h1>
        <p className="text-[13.5px] text-text-muted">{about?.what}</p>
        <p className="text-[12.5px] text-text-faint">This prototype goes deep on the Data Browser and Schema Builder; this screen keeps its place in the navigation.</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {about?.table && <Button variant="primary" icon={<Database size={14} />} onClick={() => openTable(about.table!)}>Browse {about.table}</Button>}
          <Button variant="secondary" icon={<Database size={14} />} onClick={() => go("data")}>Data Browser</Button>
          <Button variant="ghost" icon={<FileCode2 size={14} />} onClick={() => go("schema")}>Schema Builder <ArrowRight size={13} /></Button>
        </div>
      </div>
    </div>
  );
}
