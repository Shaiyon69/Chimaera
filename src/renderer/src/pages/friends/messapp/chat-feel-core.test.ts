import assert from "node:assert/strict";
import test from "node:test";

import {
  chatTime,
  isJumboEmoji,
  isSwipe,
  mergeReads,
  pinnedFirst,
  seenMessage,
  swipeOffset,
  scrolledUp,
} from "./chat-feel-core.js";

test("a message only follows the finger toward the middle, up to a limit", () => {
  assert.equal(swipeOffset(40, false), 40);
  assert.equal(swipeOffset(-40, false), 0);
  assert.equal(swipeOffset(-300, true), -88);
  assert.equal(swipeOffset(40, true), 0);
});

test("a read time never moves back", () => {
  const early = "2026-01-01T00:00:01+00:00";
  const late = "2026-01-01T00:00:02Z";
  assert.deepEqual(mergeReads({ ann: late }, { ann: early, bob: early }), {
    ann: late,
    bob: early,
  });
  assert.deepEqual(mergeReads({ ann: early }, { ann: late }), { ann: late });
});

test("a mostly vertical movement is a scroll", () => {
  assert.equal(isSwipe(30, 5), true);
  assert.equal(isSwipe(30, 30), false);
  assert.equal(isSwipe(6, 0), false);
});

test("one to three emoji are jumbo, text and digits are not", () => {
  assert.equal(isJumboEmoji("👍"), true);
  assert.equal(isJumboEmoji("👍🏽 ❤️"), true);
  assert.equal(isJumboEmoji("👨‍👩‍👧"), true);
  assert.equal(isJumboEmoji("😂😂😂😂"), false);
  assert.equal(isJumboEmoji("ok 👍"), false);
  assert.equal(isJumboEmoji("123"), false);
  assert.equal(isJumboEmoji(" "), false);
  assert.equal(isJumboEmoji(null), false);
});

test("chat times shorten with age", () => {
  const now = new Date(2026, 5, 15, 18, 0);
  const at = (...args: [number, number, number, number]) =>
    new Date(...args).toISOString();
  assert.match(chatTime(at(2026, 5, 15, 9), now), /9/);
  assert.equal(
    chatTime(at(2026, 5, 13, 9), now),
    new Date(2026, 5, 13).toLocaleDateString([], { weekday: "short" })
  );
  assert.match(chatTime(at(2025, 5, 13, 9), now), /2025/);
});

test("pinned rows lead and order holds inside each half", () => {
  assert.deepEqual(
    pinnedFirst(["a", "b", "c", "d"], ["d", "b"], (id) => id),
    ["b", "d", "a", "c"]
  );
});

test("seen marks my newest read message and names its readers", () => {
  const line = (
    id: string,
    mine: boolean,
    second: number,
    status?: string
  ) => ({
    id,
    mine,
    status,
    createdAt: `2026-01-01T00:00:0${second}.000Z`,
  });
  const lines = [
    line("a", true, 1),
    line("b", true, 3),
    line("c", false, 4),
    line("d", true, 5),
    line("e", true, 6, "sending"),
  ];
  assert.equal(seenMessage(lines, {}), null);
  assert.deepEqual(
    seenMessage(lines, {
      ann: "2026-01-01T00:00:03+00:00",
      bob: "2026-01-01T00:00:01+00:00",
    }),
    { id: "b", by: ["ann"] }
  );
  assert.equal(
    seenMessage(lines, { ann: "2026-01-01T00:00:09+00:00" })?.id,
    "d"
  );
});

test("only a move up at the same height counts as scrolling up", () => {
  const before = { top: 5001, height: 5908 };
  assert.equal(scrolledUp(before, { top: 4800, height: 5908 }), true);
  assert.equal(scrolledUp(before, { top: 5001, height: 5908 }), false);
  // Seen on a phone: the list shrank by 60, then grew, before the scroll event came.
  assert.equal(scrolledUp(before, { top: 4941, height: 6004 }), false);
});
