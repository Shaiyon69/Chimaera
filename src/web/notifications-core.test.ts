import assert from "node:assert/strict";
import { test } from "node:test";

import { notificationState } from "./notifications-core.js";

test("asks until the person answers, and again when the permission was taken back", () => {
  assert.equal(notificationState("default", null), "ask");
  assert.equal(notificationState("default", "on"), "ask");
  // Another account allowed it here. This one has not said yes.
  assert.equal(notificationState("granted", null), "ask");
});

test("a yes needs the permission, and a no holds without it", () => {
  assert.equal(notificationState("granted", "on"), "on");
  assert.equal(notificationState("granted", "off"), "off");
  assert.equal(notificationState("default", "off"), "off");
});

test("a block and a missing feature come before any answer", () => {
  for (const saved of ["on", "off", null]) {
    assert.equal(notificationState("denied", saved), "blocked");
    assert.equal(notificationState(null, saved), "unsupported");
  }
});
