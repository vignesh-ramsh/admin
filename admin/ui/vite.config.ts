import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

// base MUST match the prefix admin mounts this SPA under
// (arc.gateway.mount_spa(dist, prefix="admin") in admin/__init__.py), and the
// BrowserRouter basename in src/main.tsx.
const apiTarget = process.env.VITE_ARC_API || "http://127.0.0.1:8000";
const HERE = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: "/admin/",
  resolve: { alias: { "@": path.resolve(HERE, "src") }, dedupe: ["react", "react-dom"] },
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 1200 },
  server: {
    proxy: {
      "/api": apiTarget,
      "/login": apiTarget,
      "/logout": apiTarget,
      "/whoami": apiTarget,
      "/refresh": apiTarget,
      "/me": apiTarget,
      "/impersonate": apiTarget,
      "/files": apiTarget,
      "/forgot-password": apiTarget,
      "/reset-password": apiTarget,
    },
  },
});
