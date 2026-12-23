import assert from "node:assert/strict";
import { test } from "node:test";

import { createFileCache } from "./file-cache-core.js";

const blob = (size: number) => new Blob([new Uint8Array(size)]);

test("one file is loaded once, even when asked for twice at the same time", async () => {
  const cache = createFileCache(100);
  let loads = 0;
  const load = async () => {
    loads += 1;
    return blob(10);
  };
  const [a, b] = await Promise.all([
    cache.get("m:0", load),
    cache.get("m:0", load),
  ]);
  assert.equal(a, b);
  assert.equal(await cache.get("m:0", load), a);
  assert.equal(loads, 1);
});

test("a failed load is tried again", async () => {
  const cache = createFileCache(100);
  await assert.rejects(cache.get("m:0", () => Promise.reject(new Error("x"))));
  assert.equal((await cache.get("m:0", async () => blob(3))).size, 3);
});

test("the least recently used file goes first past the limit", async () => {
  const cache = createFileCache(25);
  cache.keep("a:0", blob(10));
  cache.keep("b:0", blob(10));
  await cache.get("a:0", async () => blob(1));
  cache.keep("c:0", blob(10));
  assert.equal((await cache.get("a:0", async () => blob(1))).size, 10);
  assert.equal((await cache.get("b:0", async () => blob(1))).size, 1);
});

test("a forgotten message leaves nothing, not even a load still running", async () => {
  const cache = createFileCache(100);
  cache.keep("m:0", blob(5));
  let finish: (value: Blob) => void = () => undefined;
  const slow = cache.get("m:1", () => new Promise((r) => (finish = r)));
  cache.forget("m");
  finish(blob(7));
  await slow;
  assert.equal((await cache.get("m:0", async () => blob(1))).size, 1);
  assert.equal((await cache.get("m:1", async () => blob(2))).size, 2);
});
