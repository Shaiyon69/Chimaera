import assert from "node:assert/strict";
import test from "node:test";

import { linkPreview } from "./link-preview.js";

const ID = "dQw4w9WgXcQ";

test("asks only YouTube for a card, never the site of another link", async (t) => {
  const asked: string[] = [];
  const pictures: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(url);
    return Response.json({ title: " A \n video ", author_name: "Someone" });
  });
  const globals = globalThis as { Image?: unknown };
  globals.Image = class {
    set src(url: string) {
      pictures.push(url);
    }
    decode = () => Promise.reject(new Error("no picture"));
  };
  t.after(() => delete globals.Image);

  for (const link of [
    "https://example.com/page",
    `https://youtube.com.evil.test/watch?v=${ID}`,
    `https://notyoutube.com/watch?v=${ID}`,
    `https://youtu.be.evil.test/${ID}`,
    `https://evil.test/https://youtu.be/${ID}`,
    `https://youtube.com@evil.test/watch?v=${ID}`,
    "https://www.youtube.com/redirect?q=https://evil.test",
  ])
    assert.equal(await linkPreview(link), null, link);
  assert.deepEqual([asked, pictures], [[], []]);

  // Without its picture the card still goes out, with the link as it was typed.
  const link = `https://youtu.be/${ID}?si=share`;
  assert.deepEqual(await linkPreview(link), {
    url: link,
    title: "A video",
    description: "Someone",
    site: "YouTube",
    image: undefined,
  });
  assert.deepEqual(
    [...asked, ...pictures].map((url) => new URL(url).hostname),
    ["www.youtube.com", "i.ytimg.com"]
  );
  assert(!asked[0].includes("share"));
});
