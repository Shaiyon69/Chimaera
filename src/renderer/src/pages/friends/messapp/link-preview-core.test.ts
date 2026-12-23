import assert from "node:assert/strict";
import test from "node:test";

import {
  firstLink,
  isOnlyLink,
  remarkBareLinks,
  youtubeId,
} from "./link-preview-core.js";

test("finds the link without the sentence around it", () => {
  assert.equal(firstLink("see https://a.b/c?d=1, ok"), "https://a.b/c?d=1");
  assert.equal(firstLink("(at https://a.b/x)."), "https://a.b/x");
  assert.equal(firstLink("https://a.b/x_(y)"), "https://a.b/x_(y)");
  assert.equal(firstLink("no javascript:alert(1) link"), null);
  assert.equal(firstLink("https://"), null);
});

test("knows a message that is only a link", () => {
  assert.equal(isOnlyLink(" https://a.b/c?d=1 "), true);
  assert.equal(isOnlyLink("github.com/x"), true);
  assert.equal(isOnlyLink("see https://a.b"), false);
  assert.equal(isOnlyLink("https://a.b https://c.d"), false);
  assert.equal(isOnlyLink("https://a.b!"), false);
  assert.equal(isOnlyLink("hello"), false);
  assert.equal(isOnlyLink(""), false);
});

test("reads the video id only from YouTube", () => {
  const id = "dQw4w9WgXcQ";
  for (const link of [
    `https://www.youtube.com/watch?v=${id}&t=3`,
    `https://youtu.be/${id}?si=x`,
    `https://m.youtube.com/shorts/${id}`,
    `https://music.youtube.com/watch?v=${id}`,
  ]) {
    assert.equal(youtubeId(link), id);
  }
  assert.equal(youtubeId(`https://youtube.com.evil.test/watch?v=${id}`), null);
  assert.equal(youtubeId("https://youtube.com/watch?v=../../x"), null);
  assert.equal(youtubeId("https://youtube.com/@someone"), null);
});

test("finds links typed without https", () => {
  assert.equal(firstLink("try github.com/a/b."), "https://github.com/a/b");
  assert.equal(firstLink("www.shopee.ph"), "https://www.shopee.ph");
  assert.equal(
    firstLink("youtu.be/dQw4w9WgXcQ"),
    "https://youtu.be/dQw4w9WgXcQ"
  );
  assert.equal(firstLink("Example.COM?q=1"), "https://Example.COM?q=1");
  for (const text of ["me@mail.com", "a.co@mail.com", "ok.then", "x.com.txt"]) {
    assert.equal(firstLink(text), null, text);
  }
});

test("links bare addresses in the text and leaves real links alone", () => {
  const link = { type: "link", url: "https://a.com", children: [] };
  const tree = {
    type: "root",
    children: [{ type: "text", value: "see github.com, ok" }, link],
  };
  remarkBareLinks()(tree);
  assert.deepEqual(tree.children, [
    { type: "text", value: "see " },
    {
      type: "link",
      url: "https://github.com",
      children: [{ type: "text", value: "github.com" }],
    },
    { type: "text", value: ", ok" },
    link,
  ]);
});
