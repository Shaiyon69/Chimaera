import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { dayDiff, foldCalls, groupLines } from "./message-groups.js";

const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 9, day, hour, minute).toISOString();

const line = (id: string, mine: boolean, createdAt: string) => ({
  id,
  sender: mine ? "me" : "them",
  createdAt,
});

describe("message groups", () => {
  it("opens each day with a separator", () => {
    const items = groupLines([
      line("a", true, at(23, 23, 50)),
      line("b", true, at(24, 0, 5)),
    ]);

    assert.deepEqual(
      items.map((i) => i.kind),
      ["day", "line", "day", "line"]
    );
  });

  it("splits runs at another sender and at a membership line", () => {
    const from = (id: string, sender: string, system?: object) => ({
      id,
      sender,
      createdAt: at(24, 10),
      system,
    });
    const items = groupLines([
      from("a", "ana"),
      from("b", "bob"),
      from("c", "bob", { kind: "left" }),
      from("d", "bob"),
    ]);

    assert.deepEqual(
      items.flatMap((i) => (i.kind === "line" ? [i.startsGroup] : [])),
      [true, true, true, true]
    );
  });

  it("groups one sender's messages within five minutes", () => {
    const items = groupLines([
      line("a", true, at(24, 10, 0)),
      line("b", true, at(24, 10, 4)),
      line("c", true, at(24, 10, 20)),
    ]).filter((i) => i.kind === "line");

    assert.deepEqual(
      items.map((i) => [i.startsGroup, i.endsGroup]),
      [
        [true, false],
        [false, true],
        [true, true],
      ]
    );
  });

  it("splits a group when the sender changes", () => {
    const items = groupLines([
      line("a", true, at(24, 10, 0)),
      line("b", false, at(24, 10, 1)),
    ]).filter((i) => i.kind === "line");

    assert.deepEqual(
      items.map((i) => [i.startsGroup, i.endsGroup]),
      [
        [true, true],
        [true, true],
      ]
    );
  });

  it("splits a group at midnight even inside five minutes", () => {
    const items = groupLines([
      line("a", true, at(23, 23, 59)),
      line("b", true, at(24, 0, 1)),
    ]).filter((i) => i.kind === "line");

    assert.equal(items[0].endsGroup, true);
    assert.equal(items[1].startsGroup, true);
  });

  it("counts calendar days, not 24-hour spans", () => {
    const now = new Date(2026, 9, 24, 0, 30);
    assert.equal(dayDiff(at(24, 0, 1), now), 0);
    assert.equal(dayDiff(at(23, 23, 59), now), 1);
    assert.equal(dayDiff(at(20, 12), now), 4);
  });

  it("handles no messages", () => {
    assert.deepEqual(groupLines([]), []);
  });
});

describe("foldCalls", () => {
  const call = (id: string, day = 23) => ({
    ...line(id, true, at(day, 12)),
    system: { kind: "call" },
  });
  const shape = (lines: ReturnType<typeof call>[], open: string[] = []) =>
    foldCalls(groupLines(lines), open).map((item) => {
      if (item.kind === "line") return item.line.id;
      return item.kind === "calls" ? item.ids.join("+") : "day";
    });

  it("keeps the newest call and folds the ones before it", () => {
    assert.deepEqual(shape([call("a"), call("b"), call("c")]), [
      "day",
      "a+b",
      "c",
    ]);
  });

  it("shows them all when one of them was opened", () => {
    assert.deepEqual(shape([call("a"), call("b"), call("c")], ["b"]), [
      "day",
      "a+b",
      "a",
      "b",
      "c",
    ]);
  });

  it("leaves two calls alone, and stops at a message or a new day", () => {
    const message = { ...call("m"), system: { kind: "joined" } };
    assert.deepEqual(
      shape([call("a"), call("b"), message, call("c"), call("d", 24)]),
      ["day", "a", "b", "m", "c", "day", "d"]
    );
  });
});
