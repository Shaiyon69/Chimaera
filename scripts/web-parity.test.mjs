import assert from "node:assert/strict";
import { test } from "node:test";

import { webProblems, webVersions } from "./web-parity.mjs";

const versions = new Set(["platform", "openExternal"]);

test("a used channel without a web version is named with its file", () => {
  assert.deepEqual(
    webProblems(
      {
        "/app/channel.tsx":
          "void window.electron.openExternal(url); globalThis.electron?.chatSync(token);",
      },
      versions
    ),
    ["/app/channel.tsx: window.electron.chatSync has no web version"]
  );
});

test("a use the check cannot read fails too", () => {
  assert.deepEqual(
    webProblems(
      { "/app/a.ts": "const { chatSync } = window.electron;" },
      versions
    ),
    ["/app/a.ts: name the channel, as in window.electron.name"]
  );
});

test("an Android plugin in the website fails", () => {
  assert.deepEqual(
    webProblems(
      { "/x/node_modules/@tauri-apps/api/core.js": "invoke()" },
      versions
    ),
    [
      "/x/node_modules/@tauri-apps/api/core.js: Tauri code only runs in the apps",
    ]
  );
  // Imported, but nothing of it is left in the build.
  assert.deepEqual(
    webProblems({ "/x/node_modules/@tauri-apps/api/core.js": "" }, versions),
    []
  );
});

test("the web versions are the exports of src/web/electron.ts", () => {
  assert.deepEqual(
    webVersions(
      'export const platform = "web";\nconst local = 1;\nexport const openExternal: E["openExternal"] = open;\n'
    ),
    versions
  );
});
