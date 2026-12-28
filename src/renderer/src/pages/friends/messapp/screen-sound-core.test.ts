import assert from "node:assert/strict";
import test from "node:test";

import { fromBase64Pcm, nextStart } from "./screen-sound-core.js";

test("sound plays without gaps and never falls far behind", () => {
  assert.equal(nextStart(5.02, 5), 5.02);
  assert.equal(nextStart(4.9, 5), 5.06);
  assert.equal(nextStart(5.4, 5), null);
});

test("samples split into left and right", () => {
  const bytes = Buffer.alloc(9);
  bytes.writeInt16LE(16_384, 0);
  bytes.writeInt16LE(-32_768, 2);
  bytes.writeInt16LE(0, 4);
  bytes.writeInt16LE(8192, 6);
  const [left, right] = fromBase64Pcm(bytes.toString("base64"));
  assert.deepEqual([...left], [0.5, 0]);
  assert.deepEqual([...right], [-1, 0.25]);
});
