// The public website (src/web). Separate from the app build in vite.tauri.config.ts.
// index.html is the app. link.html holds the pages anyone can open (invite, reset, downloads), and
// must stay free of launcher, Electron shim, chat and Supabase library code.
import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineConfig, type Plugin } from "vite";
import { webParity } from "./scripts/web-parity.mjs";

/** The local server's part of the rewrites in public/vercel.json. */
const linkPages: Plugin = {
  name: "link-pages",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (/^\/(join|reset|download)\/?(\?|$)/.test(request.url ?? ""))
        request.url = "/link.html";
      next();
    });
  },
};

export default defineConfig({
  root: "src/web",
  // As in the app build. Without these the GIF key is never read.
  envDir: resolve("."),
  envPrefix: ["RENDERER_VITE_", "VITE_"],
  build: {
    outDir: resolve("out/web"),
    emptyOutDir: true,
    target: "es2022",
    // The security policy in public/vercel.json refuses data: addresses for all but pictures.
    assetsInlineLimit: 0,
    rollupOptions: {
      // Pages import from these folders, which also hold the launcher's parts, and from Tauri's
      // library. Take only what is used.
      treeshake: {
        // Else a memo() card nobody uses is kept, with all it imports.
        manualPureFunctions: ["memo"],
        moduleSideEffects: (id) =>
          !/\/src\/renderer\/src\/(components|hooks|pages\/library)\/.*\.tsx?$|\/@tauri-apps\//.test(
            id
          ),
      },
      input: [resolve("src/web/index.html"), resolve("src/web/link.html")],
    },
  },
  // Some libraries read process.env. Vite would replace it with {}; app-entry.ts sets the real one.
  define: {
    "process.env": "globalThis.process.env",
    // Known at build time, so what only the installed apps do is left out of the build.
    "globalThis.__CHIMAERA_PROCESS__": '{ "platform": "web" }',
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: {
      "@renderer": resolve("src/renderer/src"),
      "@shared": resolve("src/shared"),
    },
  },
  css: { preprocessorOptions: { scss: { api: "modern" } } },
  plugins: [react(), linkPages, webParity()],
});
