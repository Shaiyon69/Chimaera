import assert from "node:assert/strict";
import { test } from "node:test";

import { shareInFlight } from "./in-flight-core.js";

test("callers at the same time share one request, later ones send a new one", async () => {
  let calls = 0;
  const load = shareInFlight(
    async (id: string) => `${id}:${++calls}`,
    (id) => id
  );

  const [a, b, other] = await Promise.all([load("x"), load("x"), load("y")]);
  assert.equal(a, "x:1");
  assert.equal(b, "x:1");
  assert.equal(other, "y:2");
  assert.equal(await load("x"), "x:3");
});

test("a failed request is not kept", async () => {
  let fail = true;
  const load = shareInFlight(async () => {
    if (fail) throw new Error("offline");
    return "ok";
  });

  await assert.rejects(load(), /offline/);
  fail = false;
  assert.equal(await load(), "ok");
});
