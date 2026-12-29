// The public website (src/web). Separate from the app build in vite.tauri.config.ts, and it must
// stay free of launcher, Electron shim, chat and Supabase library code.
import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  build: {
    outDir: resolve("out/web"),
    emptyOutDir: true,
    // The security policy in public/vercel.json refuses data: addresses.
    assetsInlineLimit: 0,
  },
  css: { preprocessorOptions: { scss: { api: "modern" } } },
  plugins: [react()],
});
