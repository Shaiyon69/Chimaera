import { test } from "node:test";
import assert from "node:assert/strict";
import { codeLanguage, hasMarkdown, safeHttpUrl } from "./markdown-core.js";

test("plain prose skips markdown", () => {
  assert.equal(hasMarkdown("see you at 5"), false);
  assert.equal(hasMarkdown("hello there"), false);
});

test("markup, lists and links take the markdown path", () => {
  for (const text of [
    "**bold**",
    "`code`",
    "1. first",
    "https://x.y",
    "www.x.y",
    "> quote",
  ]) {
    assert.equal(hasMarkdown(text), true, text);
  }
});

test("only http(s) links survive", () => {
  assert.equal(safeHttpUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeHttpUrl("http://example.com"), "http://example.com/");
  assert.equal(safeHttpUrl("javascript:alert(1)"), null);
  assert.equal(safeHttpUrl("file:///etc/passwd"), null);
  assert.equal(safeHttpUrl("not a url"), null);
  assert.equal(safeHttpUrl(undefined), null);
});

test("fenced code language from its class", () => {
  assert.equal(codeLanguage(["language-ts"]), "ts");
  assert.equal(codeLanguage("language-C++"), "c++");
  assert.equal(codeLanguage(["foo"]), null);
  assert.equal(codeLanguage(undefined), null);
});
