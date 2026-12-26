import assert from "node:assert/strict";
import test from "node:test";
import { cachedImage } from "./cached-image.js";

test("an address that already goes through the cache is not wrapped again", () => {
  const once = "http://cached-image.localhost/https%3A%2F%2Fa.b%2Fx.png";
  assert.equal(cachedImage(once), once);
  assert.notEqual(cachedImage("https://a.b/x.png"), "https://a.b/x.png");
});
