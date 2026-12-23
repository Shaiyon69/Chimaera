import assert from "node:assert/strict";
import test from "node:test";

import { isExpired, renewedExpiry } from "./disappearing-core.js";

const createdAt = "2026-01-01T00:00:00.000Z";
const at = Date.parse(createdAt);

test("a line expires at its time, but not before it was sent", () => {
  assert.equal(isExpired({ createdAt }, at), false);
  assert.equal(isExpired({ createdAt, expiresAt: at + 1 }, at), false);
  assert.equal(isExpired({ createdAt, expiresAt: at }, at), true);
  assert.equal(
    isExpired({ createdAt, expiresAt: at, status: "failed" }, at),
    false
  );
});

test("a retry gets the full time again", () => {
  assert.equal(renewedExpiry({ createdAt, expiresAt: at + 5 }, 100), 105);
  assert.equal(renewedExpiry({ createdAt }, 100), undefined);
});
