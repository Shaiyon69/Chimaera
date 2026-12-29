import assert from "node:assert/strict";
import { test } from "node:test";

import { createWarmer } from "./warm-core.js";

const setup = (fail = false) => {
  const asked: string[] = [];
  const warmer = createWarmer(async (id: string) => {
    asked.push(id);
    if (fail && asked.length === 1) throw new Error("offline");
    return `${id}${asked.length}`;
  });
  return { asked, warmer };
};

test("a page under a resting pointer is loaded once and used once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { asked, warmer } = setup();
  warmer.warm("a");
  t.mock.timers.tick(60);
  assert.equal(await warmer.take("a"), "a1");
  assert.equal(await warmer.take("a"), "a2");
  assert.deepEqual(asked, ["a", "a"]);
});

test("a pointer passing over asks for nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { asked, warmer } = setup();
  warmer.warm("a");
  t.mock.timers.tick(30);
  warmer.warm("b");
  warmer.cancel();
  t.mock.timers.tick(100);
  assert.deepEqual(asked, []);
});

test("an old, failed or other page is loaded again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const old = setup();
  old.warmer.warm("a");
  t.mock.timers.tick(60);
  t.mock.timers.tick(10_000);
  assert.equal(await old.warmer.take("a"), "a2");

  const failed = setup(true);
  failed.warmer.warm("a");
  t.mock.timers.tick(60);
  assert.equal(await failed.warmer.take("a"), "a2");

  const other = setup();
  other.warmer.warm("a");
  t.mock.timers.tick(60);
  assert.equal(await other.warmer.take("b"), "b2");
});
