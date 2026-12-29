// Builds the test page into out/chat-web-page. It is no part of the website build.
import { resolve } from "path";
import { defineConfig, type Plugin } from "vite";

const testBuild = (): Plugin => ({
  name: "test-build",
  enforce: "pre",
  resolveId: (id) =>
    id.endsWith("/out/chat-web/chat_web.js")
      ? resolve("scripts/chat-web-test/chat_web.js")
      : undefined,
});

export default defineConfig({
  root: "scripts/chat-web-test",
  build: {
    outDir: resolve("out/chat-web-page"),
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
  },
  worker: { plugins: () => [testBuild()] },
});
