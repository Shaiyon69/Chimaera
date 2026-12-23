import assert from "node:assert/strict";
import { test } from "node:test";

import { quoteOf } from "./forward-core.js";

test("every line is quoted and what is typed after it is not", () => {
  assert.equal(quoteOf("one\n\ntwo\n"), "> one\n> \n> two\n\n");
});

test("a photo without a caption leaves the draft empty", () => {
  assert.equal(quoteOf(" "), "");
});
