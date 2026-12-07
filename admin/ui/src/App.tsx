import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { ForgotPasswordPage, LoginPage, ResetPasswordPage } from "./auth/AuthPages";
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

/* The address bar picks the page; the shell stays mounted while it changes.
   A page that owns deeper URLs (the open table, row or schema file) reads the
   rest of the path itself, through useWorkspace(). */
function Signed() {
  const { page } = useWorkspace();
  // Still the sample "server" for the pages that have not moved to the API: running jobs advance.
  useEffect(() => {
    const id = window.setInterval(tickJobs, 800);
    return () => window.clearInterval(id);
  }, []);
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
        <Route path="/settings/*" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to={page === "overview" ? "/health" : "/data"} replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  const { loading, authenticated } = useAuth();
  if (loading) return null;
  if (!authenticated) {
    return (
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/health" replace />} />
      <Route path="/" element={<Navigate to="/data" replace />} />
      <Route path="*" element={<Signed />} />
    </Routes>
  );
}
