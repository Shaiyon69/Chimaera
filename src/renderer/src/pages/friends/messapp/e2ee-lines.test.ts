import assert from "node:assert/strict";
import { test } from "node:test";

import {
  fileIndex,
  mergeLines,
  toBase64,
  toChatLine,
  type StoredMessage,
} from "./e2ee-lines.js";

const message = (over: Partial<StoredMessage> = {}): StoredMessage => ({
  id: "m1",
  fromUser: "ana",
  at: Date.UTC(2026, 11, 19, 12),
  text: "hi",
  edited: false,
  failed: false,
  reactions: {},
  ...over,
});

test("a new-format message maps to the panel's line", () => {
  const line = toChatLine(
    message({
      replyTo: "m0",
      edited: true,
      reactions: { "👍": ["ana", "bob"], "😂": ["bob"] },
      files: [{ name: "cat.png", mime: "image/png", size: 9, spoiler: true }],
    }),
    "bob"
  );
  assert.equal(line.mine, false);
  assert.equal(line.createdAt, "2026-12-19T12:00:00.000Z");
  assert.equal(line.replyToId, "m0");
  assert.equal(line.edited, true);
  assert.deepEqual(line.reactions, [
    { profile_id: "ana", emoji: "👍" },
    { profile_id: "bob", emoji: "👍" },
    { profile_id: "bob", emoji: "😂" },
  ]);
  assert.equal(line.attachments[0].file_name, "cat.png");
  assert.equal(line.attachments[0].is_spoiler, true);
  assert.equal(fileIndex(line.attachments[0]), 0);
});

test("a message that would not decrypt shows as unreadable", () => {
  const line = toChatLine(message({ failed: true }), "ana");
  assert.equal(line.mine, true);
  assert.equal(line.text, null);
  assert.equal(line.replyToId, null);
});

test("merge replaces by id, sorts by time and keeps sending lines last", () => {
  const at = (id: string, minute: number, text = id) =>
    toChatLine(
      message({ id, text, at: Date.UTC(2026, 0, 1, 0, minute) }),
      "ana"
    );
  const sending = { ...at("local-1", 0), status: "sending" as const };
  const merged = mergeLines(
    [at("b", 2), sending, at("a", 1)],
    [at("b", 2, "edited"), at("c", 3)]
  );
  assert.deepEqual(
    merged.map((l) => [l.id, l.text]),
    [
      ["a", "a"],
      ["b", "edited"],
      ["c", "c"],
      ["local-1", "local-1"],
    ]
  );
});

test("base64 matches Node's for data past one chunk", () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
  assert.equal(toBase64(bytes.buffer), Buffer.from(bytes).toString("base64"));
});
