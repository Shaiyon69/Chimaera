import assert from "node:assert/strict";
import test from "node:test";

import { normalizeLook, themeRow, themeVars } from "./chat-look-core.js";

test("shared ids pass through, anything else falls back", () => {
  assert.deepEqual(normalizeLook({ theme_id: "ocean", wallpaper: "waves" }), {
    themeId: "ocean",
    wallpaper: "waves",
  });
  assert.deepEqual(
    normalizeLook({ theme_id: "url(x)", wallpaper: "custom:a/b.png" }),
    { themeId: "mono", wallpaper: "default" }
  );
  assert.deepEqual(normalizeLook({}), {
    themeId: "mono",
    wallpaper: "default",
  });
});

test("a theme colors own bubbles and tints wallpapers", () => {
  assert.equal(themeVars("amber")["--own"], "#fbbf24");
  assert.equal(themeVars("nope")["--own"], themeVars("mono")["--own"]);
});

test("a theme the shared column refuses survives being saved", () => {
  for (const id of ["gold", "ocean", "mono"]) {
    assert.equal(normalizeLook(themeRow(id)).themeId, id);
  }
  assert.equal(themeRow("gold").theme_id, "mono");
  assert.equal(normalizeLook({ theme_color: "#6366f1" }).themeId, "mono");
});
