import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  groupReactions,
  nextReaction,
  withReaction,
} from "./reactions-core.js";

const both = [
  { profile_id: "me", emoji: "👍" },
  { profile_id: "peer", emoji: "👍" },
];

describe("reactions", () => {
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
