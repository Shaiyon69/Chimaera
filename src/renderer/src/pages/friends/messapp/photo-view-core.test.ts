import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_PHOTO_ZOOM,
  WHOLE_PHOTO,
  clampView,
  zoomAt,
} from "./photo-view-core.js";

const photo = { width: 400, height: 300 };
const screen = { width: 400, height: 800 };

test("zooming keeps the touched spot in place", () => {
  const view = zoomAt(WHOLE_PHOTO, 4, { x: 100, y: 50 }, photo, screen);
  assert.deepEqual(view, { zoom: 4, x: -300, y: -150 });
});

test("a photo cannot be dragged off the screen", () => {
  assert.deepEqual(
    clampView({ zoom: 2, x: 999, y: 999 }, photo, screen),
    // Still shorter than the screen, so it stays centered.
    { zoom: 2, x: 200, y: 0 }
  );
});

test("zooming out ends at the whole photo", () => {
  const zoomed = { zoom: 2, x: 200, y: 0 };
  const view = zoomAt(zoomed, 0.5, { x: 30, y: 30 }, photo, screen);
  assert.equal(view.zoom, 1);
  assert.ok(view.x === 0 && view.y === 0);
  assert.equal(
    zoomAt(zoomed, 99, { x: 0, y: 0 }, photo, screen).zoom,
    MAX_PHOTO_ZOOM
  );
});
