import assert from "node:assert/strict";
import test from "node:test";

import {
  endAllTransfers,
  endTransfer,
  onTransfers,
  reportTransfer,
  transferPercent,
} from "./file-progress-core.js";

test("finds a file's transfer by its size and direction until it ends", () => {
  let calls = 0;
  const stop = onTransfers(() => calls++);
  const size = 2_000_000;
  reportTransfer({ id: 1, up: true, done: 500_000, total: size + 28 });
  assert.equal(transferPercent(size, true), 24);
  assert.equal(transferPercent(size, false), null);
  assert.equal(transferPercent(size - 100, true), null);
  assert.equal(transferPercent(size + 100, true), null);
  endTransfer(1);
  endTransfer(1);
  assert.equal(transferPercent(size, true), null);
  assert.equal(calls, 2);
  reportTransfer({ id: 2, up: false, done: size, total: size });
  assert.equal(transferPercent(size, false), 100);
  endAllTransfers();
  assert.equal(transferPercent(size, false), null);
  stop();
});
