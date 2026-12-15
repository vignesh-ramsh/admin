import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/theme/ThemeContext";
import "./index.css";
import { queryClient } from "./api/query";
import { AuthProvider } from "./auth/AuthContext";
import { BrandingProvider } from "./branding/BrandingContext";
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

/* The service worker (public/sw.js) only makes the console installable — it caches nothing. Production builds
   only, so the dev server never has one. Registration failing (an insecure origin, a blocked browser) is harmless. */
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {});
  });
}

/* basename must match vite.config.ts's `base` and the prefix admin mounts the SPA under. */
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter basename="/admin">
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <BrandingProvider>
            <AuthProvider>
              <ToastProvider>
                <WorkspaceProvider>
                  <CrumbProvider>
                    <App />
                  </CrumbProvider>
                </WorkspaceProvider>
              </ToastProvider>
            </AuthProvider>
          </BrandingProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </BrowserRouter>
  </StrictMode>,
);
