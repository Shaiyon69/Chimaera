import assert from "node:assert/strict";
import { test } from "node:test";

import {
  clampPlace,
  defaultPlace,
  findLock,
  nextAttempt,
  overlaps,
  PANELS,
  parseGameId,
  readPanels,
  readPlaces,
  recentPlayTime,
  toAddress,
} from "./overlay-core.js";

test("a game id splits at its first colon only", () => {
  assert.deepEqual(parseGameId("steam:620"), {
    shop: "steam",
    objectId: "620",
  });
  assert.deepEqual(parseGameId("custom:a:b"), {
    shop: "custom",
    objectId: "a:b",
  });
});

test("the panels left open come back, also when that was none", () => {
  assert.deepEqual(readPanels(null), ["overview", "achievements", "chats"]);
  assert.deepEqual(readPanels(["chats", "voice"].join()), ["chats", "voice"]);
  assert.deepEqual(readPanels([].join()), []);
  assert.deepEqual(readPanels("old,chats"), ["chats"]);
});

test("every window starts inside the screen, and comes back onto a smaller one", () => {
  for (const screen of [
    { width: 1280, height: 720 },
    { width: 2560, height: 1440 },
  ]) {
    for (const panel of PANELS) {
      const place = defaultPlace(panel, screen);
      assert.deepEqual(clampPlace(place, screen), place, panel);
    }
  }
  assert.deepEqual(
    clampPlace(
      { x: 2000, y: -50, width: 400, height: 900 },
      { width: 1280, height: 720 }
    ),
    { x: 880, y: 0, width: 400, height: 720 }
  );
});

test("windows side by side do not overlap", () => {
  const page = { x: 400, y: 160, width: 1100, height: 800 };
  const chats = { x: 1500, y: 160, width: 360, height: 600 };
  assert.equal(overlaps(page, chats), false);
  assert.equal(overlaps(page, { ...chats, x: 1499 }), true);
  assert.equal(overlaps(page, { ...chats, x: 700, y: 960 }), false);
});

test("a broken window place is dropped, the others stay", () => {
  const chats = { x: 1, y: 2, width: 300, height: 400 };
  assert.deepEqual(readPlaces(null), {});
  assert.deepEqual(readPlaces("not json"), {});
  assert.deepEqual(readPlaces(JSON.stringify({ chats, voice: { x: 1 } })), {
    chats,
  });
});

test("the address bar opens addresses and searches for the rest", () => {
  assert.equal(toAddress(" https://a.b/c "), "https://a.b/c");
  assert.equal(toAddress("wiki.gg/x"), "https://wiki.gg/x");
  assert.equal(
    toAddress("how to cool a base"),
    "https://duckduckgo.com/?q=how%20to%20cool%20a%20base"
  );
  assert.equal(
    toAddress("file:///etc/passwd"),
    "https://duckduckgo.com/?q=file%3A%2F%2F%2Fetc%2Fpasswd"
  );
});

test("two weeks of play leaves older sessions out", () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(
    recentPlayTime(
      [
        { endedAt: 99 * day, durationMs: 5 },
        { endedAt: 80 * day, durationMs: 7 },
      ],
      100 * day
    ),
    5
  );
});

test("a retry keeps its message id, changed text gets a new one", () => {
  const first = nextAttempt(null, "hi");
  assert.equal(nextAttempt(first, "hi").id, first.id);
  assert.notEqual(nextAttempt(first, "hi!").id, first.id);
});

test("one member who can't read the chat locks it", () => {
  const fine = { ready: true, blocked: false };
  const old = { ready: false, blocked: false };
  const changed = { ready: true, blocked: true };
  assert.equal(findLock([fine, fine]), null);
  assert.equal(findLock([]), null);
  assert.equal(findLock([fine, changed])?.reason, "key_changed");
  assert.deepEqual(findLock([changed, old]), {
    reason: "not_ready",
    state: old,
  });
});
