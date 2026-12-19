import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { useWorkspace } from "./data/workspace";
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
import { EventsPage } from "./pages/system/Events";
import { SettingsPage } from "./pages/system/Settings";

/* The address bar picks the page; the shell stays mounted while it changes.
   A page that owns deeper URLs (the open table, row or schema file) reads the
   rest of the path itself, through useWorkspace(). */
function Signed() {
  const { page } = useWorkspace();
  return (
    <AppShell>
      <Routes>
        <Route path="/health" element={<Overview />} />
        <Route path="/data/*" element={<DataBrowser />} />
        <Route path="/schema/*" element={<SchemaBuilder />} />
        <Route path="/data-jobs" element={<DataJobsPage />} />
        <Route path="/trash" element={<TrashPage />} />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/roles" element={<RolesPage />} />
        <Route path="/sessions" element={<SessionsPage />} />
        <Route path="/access-keys" element={<AccessKeysPage />} />
        <Route path="/files/*" element={<FilesPage />} />
        <Route path="/jobs/*" element={<JobsPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/settings/*" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to={page === "overview" ? "/health" : "/data"} replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  // Never "not authenticated" by the time loading is false — see
  // AuthContext.tsx's own comment: gateway's guard keeps an unauthenticated
  // request from ever reaching this bundle, and AuthProvider itself hard-
  // redirects to /authn on anything else (whoami() failing, a session
  // expiring mid-visit). Nothing to render instead here while that redirect
  // is in flight either way.
  const { loading } = useAuth();
  if (loading) return null;
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/data" replace />} />
      <Route path="*" element={<Signed />} />
    </Routes>
  );
}
