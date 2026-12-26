import assert from "node:assert/strict";
import test from "node:test";
import { logoShape, visibleBox } from "./logo-box-core.js";

const picture = (rows: string[]) =>
  new Uint8ClampedArray(
    rows.flatMap((row) =>
      [...row].flatMap((c) => [255, 255, 255, { "#": 255, "~": 10 }[c] ?? 0])
    )
  );

test("finds the logo inside its transparent padding", () => {
  const rows = ["......", "~.##..", ".#..#.", "......"];
  assert.deepEqual(visibleBox(picture(rows), 6, 4), {
    left: 1,
    top: 1,
    width: 4,
    height: 2,
  });
});

test("an empty picture has no logo", () => {
  assert.equal(visibleBox(picture(["~..", "..."]), 3, 2), null);
});

test("logos of every shape cover the same area", () => {
  for (const ratio of [0.6, 1, 2.2, 13]) {
    const width = 100 * logoShape(ratio)["--logo-root"];
    assert.equal(Math.round((width * width) / ratio), 100 * 100);
  }
});
