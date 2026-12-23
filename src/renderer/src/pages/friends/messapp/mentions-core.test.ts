import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  applyMention,
  findMentionQuery,
  matchPeople,
  mentions,
  remarkMentions,
} from "./mentions-core.js";
import type { TextTreeNode } from "./markdown-core.js";

const text = (value: string): TextTreeNode => ({ type: "text", value });
const run = (...children: TextTreeNode[]) => {
  const tree: TextTreeNode = { type: "root", children };
  remarkMentions({ names: new Set(["janedoe", "bo"]), me: "bo" })(tree);
  return tree.children!.map((node) =>
    node.type === "mention"
      ? [node.data!.hProperties.className, node.children![0].value]
      : (node.value ?? node.type)
  );
};

describe("mentions", () => {
  it("finds the name being typed at the caret, but not an email", () => {
    assert.deepEqual(findMentionQuery("hey @ja", 7), { start: 4, query: "ja" });
    assert.deepEqual(findMentionQuery("@", 1), { start: 0, query: "" });
    assert.equal(findMentionQuery("hey @jane done", 14), null);
    assert.equal(findMentionQuery("bob@example.com", 15), null);
  });

  it("offers names that start with the query first, by either name", () => {
    const people = [
      { username: "Jane Doe" },
      { username: "bojan" },
      { username: "Bo" },
      { username: "x9", display_name: "Bob" },
    ];
    assert.deepEqual(
      matchPeople(people, "bo").map((p) => p.username),
      ["Bo", "bojan", "x9"]
    );
    assert.equal(matchPeople(people, "", 2).length, 2);
  });

  it("writes a name with spaces as one token", () => {
    assert.deepEqual(applyMention("hey @ja", 4, 7, "Jane Doe"), {
      text: "hey @JaneDoe ",
      caret: 13,
    });
  });

  it("marks people in the chat only, and the reader more", () => {
    assert.deepEqual(run(text("hi @JaneDoe, @Bo. and @nobody")), [
      "hi ",
      ["friends__mention", "@JaneDoe"],
      ", ",
      ["friends__mention friends__mention--me", "@Bo"],
      ". and @nobody",
    ]);
    assert.deepEqual(run({ type: "link", children: [text("@Bo")] }), ["link"]);
  });

  it("knows when a message names someone", () => {
    assert.equal(mentions("so @janedoe!", "Jane Doe"), true);
    assert.equal(mentions("so @janedoes", "Jane Doe"), false);
  });
});
