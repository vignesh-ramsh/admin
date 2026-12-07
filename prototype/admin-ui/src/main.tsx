import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@engine/theme/ThemeContext";
import "./index.css";
import { ToastProvider } from "./ui/Toast";
import { WorkspaceProvider } from "./data/workspace";
import { CrumbProvider } from "./shell/crumbs";
import { App } from "./App";

/* Nothing above touches storage while loading — every read happens at
   first render, after ensureStorage() below has run. */

/* Storage can be unavailable (sandboxed frames, private modes). The real
   theme engine reads localStorage directly, so give it an in-memory
   stand-in rather than letting the whole app fail. */
function ensureStorage() {
  try {
    const k = "__probe";
    window.localStorage.setItem(k, "1");
    window.localStorage.removeItem(k);
  } catch {
    const m = new Map<string, string>();
    const mem: Storage = {
      get length() { return m.size; },
      clear: () => m.clear(),
      getItem: (k) => (m.has(k) ? m.get(k)! : null),
      key: (i) => [...m.keys()][i] ?? null,
      removeItem: (k) => void m.delete(k),
      setItem: (k, v) => void m.set(k, String(v)),
    };
    try {
      Object.defineProperty(window, "localStorage", { value: mem, configurable: true });
    } catch {
      /* nothing more we can do */
    }
  }
}
ensureStorage();

/* First visit on a dark OS: start on a dark built-in preset. After that,
   the person's own choice (stored by the engine) always wins. */
try {
  if (!localStorage.getItem("arc-console-theme-preset") && window.matchMedia("(prefers-color-scheme: dark)").matches) localStorage.setItem("arc-console-theme-preset", "Obsidian");
} catch {
  /* ignore */
}

createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <ToastProvider>
      <WorkspaceProvider>
        <CrumbProvider>
          <App />
        </CrumbProvider>
      </WorkspaceProvider>
    </ToastProvider>
  </ThemeProvider>,
);
