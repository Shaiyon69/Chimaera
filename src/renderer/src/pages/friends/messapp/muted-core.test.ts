import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { announces, hasLoudUnread } from "./muted-core.js";

describe("muted chats", () => {
  it("only a mention gets through a mute", () => {
    assert.equal(announces(false, "sent_message"), true);
    assert.equal(announces(true, "sent_message"), false);
    assert.equal(announces(true, "mentioned_you"), true);
  });

  it("the nav dock ignores muted chats", () => {
    assert.equal(hasLoudUnread(new Set(), []), false);
    assert.equal(hasLoudUnread(new Set(["ann"]), ["ann"]), false);
    assert.equal(hasLoudUnread(new Set(["ann", "bob"]), ["ann"]), true);
  });
});
