import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";

import { isJumboEmoji } from "./chat-feel-core.js";
import { remarkWordEffects } from "./effects-core.js";
import { CHIMAERA_EMOJIS, remarkEmojis, splitEmojis } from "./emoji-core.js";
import type { TextTreeNode } from "./markdown-core.js";

test("only known names become emojis", () => {
  assert.deepEqual(splitEmojis("hi :lion::gg: :nope: 10:30:15"), [
    "hi ",
    { emoji: "lion" },
    { emoji: "gg" },
    " :nope: 10:30:15",
  ]);
  assert.deepEqual(splitEmojis("plain"), ["plain"]);
});

test("every emoji has a picture", () => {
  for (const name of CHIMAERA_EMOJIS) {
    assert.ok(
      existsSync(`src/renderer/src/assets/emojis/${name}.svg`),
      `${name}.svg`
    );
  }
});

test("emojis alone stand large", () => {
  assert.equal(isJumboEmoji(":lion: :goat:"), true);
  assert.equal(isJumboEmoji(":chimaera::chimaera::chimaera:"), true);
  assert.equal(isJumboEmoji(":lion: hi"), false);
  assert.equal(isJumboEmoji(":lion::lion::lion::lion:"), false);
});

test("an emoji stays whole inside moving words, and as text in code", () => {
  const tree: TextTreeNode = {
    type: "root",
    children: [
      { type: "text", value: "{ripple|a:lion:}{shake|:goat:}" },
      { type: "inlineCode", value: ":gg:" },
    ],
  };
  remarkWordEffects()(tree);
  remarkEmojis()(tree);
  const [, letters, shaken, code] = tree.children ?? [];
  assert.equal(letters.children?.length, 2);
  assert.equal(letters.children?.[1].children?.[0].type, "emoji");
  assert.equal(shaken.children?.[0].type, "emoji");
  assert.equal(code.value, ":gg:");
});
