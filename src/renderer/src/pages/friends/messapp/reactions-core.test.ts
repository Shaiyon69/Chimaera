import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  QUICK_REACTIONS,
  asEmoji,
  groupReactions,
  nextReaction,
  replaceQuickReaction,
  savedQuickReactions,
  withReaction,
} from "./reactions-core.js";

const both = [
  { profile_id: "me", emoji: "👍" },
  { profile_id: "peer", emoji: "👍" },
];

describe("reactions", () => {
  it("takes exactly one emoji", () => {
    for (const emoji of ["🔥", "❤️", "👍🏽", "👨‍👩‍👧", "🇵🇭"])
      assert.equal(asEmoji(` ${emoji}`), emoji);
    for (const text of ["", "a", "5", "🔥🔥", "🔥a", "🇵"])
      assert.equal(asEmoji(text), null);
  });

  it("changes one quick reaction and never holds one twice", () => {
    const changed = replaceQuickReaction(QUICK_REACTIONS, 1, "🔥");
    assert.deepEqual(changed, ["❤️", "🔥", "😮", "😢", "😡", "👍"]);
    assert.deepEqual(replaceQuickReaction(changed, 0, "👍"), [
      ...["👍", "🔥", "😮", "😢", "😡", "❤️"],
    ]);
    assert.deepEqual(savedQuickReactions(changed), changed);
  });

  it("falls back to the usual six when the saved ones are broken", () => {
    for (const saved of [[], ["🔥"], Array(6).fill("🔥"), [..."abcdef"]])
      assert.equal(savedQuickReactions(saved), QUICK_REACTIONS);
  });

  it("groups the same emoji and marks mine", () => {
    assert.deepEqual(groupReactions(both, "me"), [
      { emoji: "👍", count: 2, mine: true },
    ]);
    assert.deepEqual(groupReactions([both[1]], "me"), [
      { emoji: "👍", count: 1, mine: false },
    ]);
  });

  it("clears on the same emoji, replaces on another", () => {
    assert.equal(nextReaction(both, "me", "👍"), null);
    assert.equal(nextReaction(both, "me", "😂"), "😂");
    assert.equal(nextReaction([both[1]], "me", "👍"), "👍");
  });

  it("only ever touches my own reaction", () => {
    assert.deepEqual(withReaction(both, "me", null), [both[1]]);
    assert.deepEqual(withReaction(both, "me", "😂"), [
      both[1],
      { profile_id: "me", emoji: "😂" },
    ]);
  });
});
