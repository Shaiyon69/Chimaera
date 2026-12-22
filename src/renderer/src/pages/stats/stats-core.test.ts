import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlaySession } from "@types";
import { currentStreak, periodOf, statsFor } from "./stats-core.js";

const HOUR = 3_600_000;
const session = (gameKey: string, start: Date, hours: number): PlaySession => ({
  gameKey,
  title: gameKey,
  startedAt: start.getTime(),
  endedAt: start.getTime() + hours * HOUR,
  durationMs: hours * HOUR,
});

// 2026-03-02 is a Monday.
const sessions = [
  session("a", new Date(2026, 1, 28, 20), 1),
  session("a", new Date(2026, 2, 2, 23), 2),
  session("b", new Date(2026, 2, 4, 10), 4),
];

test("a week splits play past midnight and ranks games", () => {
  const period = periodOf("week", 0, new Date(2026, 2, 5));
  const stats = statsFor(sessions, "week", period);
  assert.deepEqual(
    stats.buckets.map((bucket) => bucket.ms / HOUR),
    [1, 1, 4, 0, 0, 0, 0]
  );
  assert.equal(stats.totalMs, 6 * HOUR);
  assert.deepEqual(
    stats.games.map((game) => game.gameKey),
    ["b", "a"]
  );
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.longestSession?.gameKey, "b");
  assert.equal(stats.busiest?.start.getDate(), 4);
});

test("a year has twelve months and an earlier period stays empty", () => {
  const now = new Date(2026, 2, 5);
  const year = statsFor(sessions, "year", periodOf("year", 0, now));
  assert.equal(year.buckets.length, 12);
  assert.equal(year.buckets[1].ms, HOUR);
  const before = statsFor(sessions, "month", periodOf("month", -2, now));
  assert.equal(before.totalMs, 0);
  assert.equal(before.busiest, null);
  assert.equal(before.longestStreak, 0);
});

test("the current streak survives until a whole day is missed", () => {
  assert.equal(currentStreak(sessions, new Date(2026, 2, 5, 9)), 3);
  assert.equal(currentStreak(sessions, new Date(2026, 2, 6, 9)), 0);
});
