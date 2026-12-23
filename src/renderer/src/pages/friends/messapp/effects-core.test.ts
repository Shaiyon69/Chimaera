import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyMessageEffect,
  applyWordEffect,
  claimFreshEffect,
  effectOf,
  parseMessageEffect,
  remarkWordEffects,
  stripEffects,
} from "./effects-core.js";
import type { TextTreeNode } from "./markdown-core.js";
import { excerpt } from "./search-core.js";

describe("message effects", () => {
  it("reads a known prefix, and leaves an unknown or empty one as text", () => {
    assert.deepEqual(parseMessageEffect("{!slam} hey"), {
      effect: "slam",
      text: "hey",
    });
    assert.equal(parseMessageEffect("{!nope} hey").effect, null);
    assert.deepEqual(parseMessageEffect("{!slam} "), {
      effect: null,
      text: "{!slam} ",
    });
  });

  it("plays for a phrase too, the lunar new year before the plain one", () => {
    assert.equal(effectOf("Happy birthday Bo!"), "balloons");
    assert.equal(effectOf("happy lunar new year"), "celebration");
    assert.equal(effectOf("{!gentle} congrats"), "gentle");
    assert.equal(effectOf("hello"), null);
  });

  it("writes markup that reads back, and strips to plain words", () => {
    assert.equal(applyMessageEffect("{!slam} hey", "love"), "{!love} hey");
    assert.equal(
      applyWordEffect("so big now", 3, 6, "big"),
      "so {big|big} now"
    );
    assert.equal(
      applyWordEffect("{!slam} a {nod|b}", 0, 0, "shake"),
      "{!slam} {shake|a b}"
    );
    assert.equal(applyWordEffect("  ", 0, 0, "shake"), "  ");
    assert.equal(stripEffects("{!slam} a {shake|b c}"), "a b c");
  });

  it("plays once for a fresh message, and again when it is sent again later", () => {
    const at = (ms: number) => ({
      sender: "ana",
      text: "pew pew",
      createdAt: new Date(ms).toISOString(),
    });
    assert.equal(claimFreshEffect(at(0), 60_000), false);
    assert.equal(claimFreshEffect(at(63_000), 60_000), true);
    assert.equal(claimFreshEffect(at(60_000), 61_000), false);
    assert.equal(claimFreshEffect(at(90_000), 90_000), true);
  });

  it("turns word markup into spans, with a whole copy beside moving letters", () => {
    const tree: TextTreeNode = {
      type: "root",
      children: [{ type: "text", value: "a {shake|b} {ripple|cd}" }],
    };
    remarkWordEffects()(tree);
    const [a, shake, space, spoken, letters] = tree.children!;
    assert.equal(a.value, "a ");
    assert.equal(shake.children![0].value, "b");
    assert.equal(space.value, " ");
    assert.equal(spoken.children![0].value, "cd");
    assert.equal(letters.data!.hProperties.ariaHidden, "true");
    assert.equal(letters.children!.length, 2);
  });
});

describe("excerpt", () => {
  it("cuts near the words found and ignores matches in markup", () => {
    assert.equal(excerpt("{shake|Pizza} tonight?", "pizza"), "Pizza tonight?");
    assert.equal(excerpt("{shake|Pizza}", "shake"), null);
    assert.equal(
      excerpt("one two three four five six seven pizza eight", "pizza"),
      "…four five six seven pizza eight"
    );
  });
});
