import assert from "node:assert/strict";
import test from "node:test";

import { PULL_REFRESH_PX, isPull, pullOffset } from "./pull-core.js";

test("only a pull straight down counts, and a long one refreshes", () => {
  assert.equal(isPull(2, 12), true);
  assert.equal(isPull(2, -12), false);
  assert.equal(isPull(-20, 12), false);
  assert.ok(pullOffset(40) < PULL_REFRESH_PX);
  assert.ok(pullOffset(130) >= PULL_REFRESH_PX);
  assert.equal(pullOffset(900), pullOffset(400));
  assert.equal(pullOffset(-30), 0);
});
