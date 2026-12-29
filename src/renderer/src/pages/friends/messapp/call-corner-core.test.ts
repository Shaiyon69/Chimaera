import assert from "node:assert/strict";
import { test } from "node:test";

import { cornerAt, cornerFor } from "./call-corner-core.js";

const room = { width: 1000, height: 600 };
const still = { x: 0, y: 0 };

test("a box let go snaps to the nearest corner", () => {
  assert.equal(cornerAt({ x: 100, y: 100 }, still, room), "top-left");
  assert.equal(cornerAt({ x: 900, y: 100 }, still, room), "top-right");
  assert.equal(cornerAt({ x: 100, y: 500 }, still, room), "bottom-left");
  assert.equal(cornerAt({ x: 900, y: 500 }, still, room), "bottom-right");
});

test("a flick carries the box past the middle, a slow drag does not", () => {
  const at = { x: 300, y: 500 };
  assert.equal(cornerAt(at, { x: 2, y: 0 }, room), "bottom-right");
  assert.equal(cornerAt(at, { x: 0.2, y: 0 }, room), "bottom-left");
});

test("arrow keys move one side at a time", () => {
  assert.equal(cornerFor("ArrowUp", "bottom-left"), "top-left");
  assert.equal(cornerFor("ArrowRight", "bottom-left"), "bottom-right");
  assert.equal(cornerFor("ArrowDown", "bottom-left"), "bottom-left");
  assert.equal(cornerFor("Enter", "bottom-left"), null);
});
