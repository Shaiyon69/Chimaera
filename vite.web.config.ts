// The public website (src/web). Separate from the app build in vite.tauri.config.ts.
// index.html is the app. link.html holds the pages anyone can open (invite, reset, downloads), and
// must stay free of launcher, Electron shim, chat and Supabase library code.
import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineConfig, type Plugin } from "vite";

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
  build: {
    outDir: resolve("out/web"),
    emptyOutDir: true,
    target: "es2022",
    // The security policy in public/vercel.json refuses data: addresses.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: [resolve("src/web/index.html"), resolve("src/web/link.html")],
    },
  },
  // Some libraries read process.env. Vite would replace it with {}; app-entry.ts sets the real one.
  define: { "process.env": "globalThis.process.env" },
  resolve: {
    alias: {
      "@renderer": resolve("src/renderer/src"),
      "@shared": resolve("src/shared"),
    },
  },
  css: { preprocessorOptions: { scss: { api: "modern" } } },
  plugins: [react(), linkPages],
});
