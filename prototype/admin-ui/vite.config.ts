import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* The prototype runs on the REAL theme engine, not a copy: `@engine/*`
   resolves straight into the production admin UI's source, so
   lib/color.ts, theme/presets.ts and theme/ThemeContext.tsx are the exact
   modules admin ships. Only ThemeContext's one network side effect
   (setMyTheme -> POST /me/theme) is swapped for a no-op stub, since the
   prototype has no backend. */
const ENGINE = path.resolve(HERE, "../../admin/ui/src");

function stubEngineApi(): Plugin {
  return {
    name: "stub-engine-api",
    enforce: "pre",
    resolveId(source, importer) {
      if (importer && importer.startsWith(ENGINE) && /\/api\/client$/.test(source)) {
        return path.resolve(HERE, "src/stubs/client.ts");
      }
      return null;
    },
  };
}

export default defineConfig({
  base: "./",
  // The engine files live outside this package; make their bare imports
  // (react) resolve to OUR node_modules, not a sibling install.
  resolve: { alias: { "@engine": ENGINE }, dedupe: ["react", "react-dom"] },
  plugins: [stubEngineApi(), react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 1200 },
});
