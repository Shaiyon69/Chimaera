import assert from "node:assert/strict";
import test from "node:test";

import { fromBase64, h264Codec } from "./phone-screen-core.js";

test("the codec name comes from the picture's format header", () => {
  const header = [0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f, 0xe9];
  assert.equal(h264Codec(Uint8Array.from(header)), "avc1.42001f");
  const later = [0, 0, 0, 1, 0x09, 0x10, 0, 0, 1, 0x27, 0x64, 0x0c, 0x28, 1];
  assert.equal(h264Codec(Uint8Array.from(later)), "avc1.640c28");
});

test("a picture without a header has no codec name", () => {
  assert.equal(h264Codec(Uint8Array.from([0, 0, 1, 0x65, 1, 2, 3, 4])), null);
  assert.equal(h264Codec(fromBase64("AAAB")), null);
});
