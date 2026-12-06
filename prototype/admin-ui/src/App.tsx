import { useWorkspace } from "./data/workspace";
import { AppShell } from "./shell/AppShell";
import { DataBrowser } from "./pages/data/DataBrowser";
import { SchemaBuilder } from "./pages/schema/SchemaBuilder";
import { Overview } from "./pages/other/Overview";
import { Placeholder } from "./pages/other/Placeholder";

export function App() {
  const { page } = useWorkspace();
  return (
    <AppShell>
      {page === "data" ? <DataBrowser /> : page === "schema" ? <SchemaBuilder /> : page === "overview" ? <Overview /> : <Placeholder key={page} page={page} />}
    </AppShell>
  );
}
