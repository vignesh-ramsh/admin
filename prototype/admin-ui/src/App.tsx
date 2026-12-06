import { useEffect } from "react";
import { useWorkspace } from "./data/workspace";
import { tickJobs } from "./data/admin";
import { AppShell } from "./shell/AppShell";
import { DataBrowser } from "./pages/data/DataBrowser";
import { SchemaBuilder } from "./pages/schema/SchemaBuilder";
import { Overview } from "./pages/other/Overview";
import { DataJobsPage } from "./pages/datajobs/DataJobs";
import { TrashPage } from "./pages/trash/Trash";
import { UsersPage } from "./pages/access/Users";
import { RolesPage } from "./pages/access/Roles";
import { SessionsPage } from "./pages/access/Sessions";
import { AccessKeysPage } from "./pages/access/AccessKeys";
import { FilesPage } from "./pages/system/Files";
import { JobsPage } from "./pages/system/Jobs";
import { SettingsPage } from "./pages/system/Settings";

const PAGES = {
  overview: Overview,
  data: DataBrowser,
  schema: SchemaBuilder,
  "data-jobs": DataJobsPage,
  trash: TrashPage,
  users: UsersPage,
  roles: RolesPage,
  sessions: SessionsPage,
  "access-keys": AccessKeysPage,
  files: FilesPage,
  jobs: JobsPage,
  settings: SettingsPage,
} as const;

export function App() {
  const { page } = useWorkspace();
  // The prototype's "server": running imports and exports advance whichever page is open.
  useEffect(() => {
    const id = window.setInterval(tickJobs, 800);
    return () => window.clearInterval(id);
  }, []);
  const Page = PAGES[page];
  return (
    <AppShell>
      <Page key={page} />
    </AppShell>
  );
}
