import assert from "node:assert/strict";
import { test } from "node:test";

import { fitTiles, tallColumns, TILE_GAP } from "./call-grid-core.js";

/** How many fit in one row of the stage. */
const perRow = (tile: number, stage: number) =>
  Math.floor((stage + TILE_GAP) / (tile + TILE_GAP));

test("every tile fits, whatever the count and the shape of the stage", () => {
  for (const [width, height] of [
    [1280, 600],
    [360, 640],
    [500, 500],
    [1920, 300],
  ]) {
    for (let count = 1; count <= 12; count++) {
      const tile = fitTiles(count, width, height);
      const rows = Math.ceil(count / perRow(tile.width, width));
      assert.ok(tile.width > 0 && tile.height > 0);
      assert.ok(rows * (tile.height + TILE_GAP) - TILE_GAP <= height);
    }
  }
});

test("two people sit side by side on a PC and stacked on a phone", () => {
  assert.equal(perRow(fitTiles(2, 1280, 600).width, 1280), 2);
  assert.deepEqual([1, 2, 3, 8].map(tallColumns), [1, 1, 2, 2]);
});

test("a stage without room gives empty tiles", () => {
  assert.deepEqual(fitTiles(3, 0, 0), { width: 0, height: 0 });
});
