import assert from "node:assert/strict";
import test from "node:test";

import {
  NO_EDITS,
  clampPan,
  isUntouched,
  outputSize,
} from "./media-editor-core.js";

const photo = { width: 4000, height: 3000 };

test("the output keeps the crop's shape and never enlarges the source", () => {
  assert.deepEqual(outputSize(NO_EDITS, photo, 1600), {
    width: 1600,
    height: 1200,
  });
  assert.deepEqual(outputSize(NO_EDITS, { width: 300, height: 200 }, 1600), {
    width: 300,
    height: 200,
  });
  assert.deepEqual(outputSize({ ...NO_EDITS, aspect: "square" }, photo, 5000), {
    width: 3000,
    height: 3000,
  });
});

test("a quarter turn swaps the sides instead of cropping", () => {
  assert.deepEqual(outputSize({ ...NO_EDITS, rotation: 90 }, photo, 1600), {
    width: 1200,
    height: 1600,
  });
});

test("the picture can't be moved out of its frame", () => {
  const far = { x: 5, y: -5 };
  const still = clampPan({ ...NO_EDITS, pan: far }, photo);
  assert.ok(Math.abs(still.x) < 1e-9 && Math.abs(still.y) < 1e-9);
  assert.deepEqual(clampPan({ ...NO_EDITS, pan: far, zoom: 2 }, photo), {
    x: 0.5,
    y: -0.5,
  });
  // A square cut from 4:3 can only slide sideways.
  const square = clampPan({ ...NO_EDITS, aspect: "square", pan: far }, photo);
  assert.ok(square.x > 0.16 && square.x < 0.17);
  assert.ok(Math.abs(square.y) < 1e-9);
});

test("only a real change re-encodes a video", () => {
  assert.equal(isUntouched(NO_EDITS, 10), true);
  assert.equal(isUntouched({ ...NO_EDITS, trimEnd: 10 }, 10), true);
  assert.equal(isUntouched({ ...NO_EDITS, trimEnd: 9 }, 10), false);
  assert.equal(isUntouched({ ...NO_EDITS, muted: true }, 10), false);
  assert.equal(isUntouched({ ...NO_EDITS, rotation: 90 }, 10), false);
});
