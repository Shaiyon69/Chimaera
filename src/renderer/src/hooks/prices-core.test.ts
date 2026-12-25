import { test } from "node:test";
import assert from "node:assert/strict";
import type { GamePriceEntry, WishlistEntry } from "@types";
import { createPriceLoader, isOnSale, sortWishlist } from "./prices-core.js";

const entry = (objectId: string, discountPercent = 0): GamePriceEntry => ({
  objectId,
  price: {
    initial: 1000,
    final: 1000,
    discountPercent,
    formattedInitial: "$10",
    formattedFinal: "$10",
    saleEndsAt: null,
  },
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("batches one tick of asks into one request and caches the answers", async () => {
  const calls: string[][] = [];
  const loader = createPriceLoader(async (ids) => {
    calls.push(ids);
    return Object.fromEntries(
      ids.filter((id) => id !== "3").map((id) => [id, entry(id)])
    );
  }, 0);
  loader.request(["1", "2"]);
  loader.request(["2", "3"]);
  await tick();
  assert.deepEqual(calls, [["1", "2", "3"]]);
  assert.equal(loader.get("1")?.objectId, "1");
  assert.equal(loader.get("3"), undefined, "left out of the answer");
  loader.request(["1", "3"]);
  await tick();
  assert.deepEqual(calls[1], ["3"], "only the id that failed is asked again");
});

test("refresh asks for every known id again and drops late old answers", async () => {
  let currency = "$";
  let release = () => {};
  const loader = createPriceLoader(async (ids) => {
    const title = currency;
    if (title === "$") await new Promise<void>((done) => (release = done));
    return Object.fromEntries(ids.map((id) => [id, { ...entry(id), title }]));
  }, 0);
  loader.request(["1"]);
  await tick();
  currency = "₱";
  loader.refresh();
  await tick();
  assert.equal(loader.get("1")?.title, "₱");
  release();
  await tick();
  assert.equal(loader.get("1")?.title, "₱");
});

test("a failed request is retried on the next ask", async () => {
  let fail = true;
  const loader = createPriceLoader(async (ids) => {
    if (fail) throw new Error("offline");
    return Object.fromEntries(ids.map((id) => [id, entry(id, 50)]));
  }, 0);
  loader.request(["9"]);
  await tick();
  assert.equal(loader.get("9"), undefined);
  fail = false;
  let heard = 0;
  loader.subscribe(() => (heard += 1));
  loader.request(["9"]);
  await tick();
  assert.equal(isOnSale(loader.get("9")), true);
  assert.equal(heard, 1);
});

test("isOnSale needs a discount", () => {
  assert.equal(isOnSale(entry("1")), false);
  assert.equal(isOnSale({ objectId: "1", price: null }), false);
  assert.equal(isOnSale(undefined), false);
});

test("a failed refresh drops the old currency instead of keeping it", async () => {
  let fails = false;
  const loader = createPriceLoader(async (ids) => {
    if (fails) throw new Error("offline");
    return Object.fromEntries(
      ids.map((id) => [id, { objectId: id } as GamePriceEntry])
    );
  }, 0);
  loader.request(["1"]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(loader.get("1"));

  fails = true;
  loader.refresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(loader.get("1"), undefined);
});

test("failed prices come back on their own, and a refresh asks for them too", async () => {
  let fails = true;
  const calls: string[][] = [];
  const answer = async (ids: string[]) => {
    calls.push(ids);
    if (fails) throw new Error("offline");
    return Object.fromEntries(ids.map((id) => [id, entry(id)]));
  };
  const wait = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  const loader = createPriceLoader(answer, 0, 20);
  loader.request(["1"]);
  await wait(10);
  assert.equal(loader.get("1"), undefined);
  fails = false;
  await wait(60);
  assert.ok(loader.get("1"), "retried without a new ask");

  fails = true;
  const slow = createPriceLoader(answer, 0, 500);
  slow.request(["2"]);
  await wait(10);
  fails = false;
  slow.refresh();
  await wait(10);
  assert.ok(slow.get("2"), "refresh includes ids that failed");
});

test("an id that never loads does not use up the retries of others", async () => {
  let offline = false;
  const loader = createPriceLoader(
    async (ids) => {
      if (offline) throw new Error("offline");
      return Object.fromEntries(
        ids.filter((id) => id !== "bad").map((id) => [id, entry(id)])
      );
    },
    0,
    2
  );
  const wait = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));
  loader.request(["bad"]);
  await wait(100);
  offline = true;
  loader.request(["2"]);
  await wait(1);
  offline = false;
  await wait(100);
  assert.ok(loader.get("2"), "retried on its own");
});

test("the wishlist shows games on sale first, then the newest added", () => {
  const wish = (objectId: string, addedAt: number): WishlistEntry => ({
    shop: "steam",
    objectId,
    title: null,
    source: "steam",
    addedAt,
  });
  const prices: Record<string, GamePriceEntry> = {
    old: entry("old"),
    sale: entry("sale", 50),
  };
  const sorted = sortWishlist(
    [wish("old", 1), wish("sale", 2), wish("unpriced", 3)],
    (e) => prices[e.objectId]
  );
  assert.deepEqual(
    sorted.map((e) => e.objectId),
    ["sale", "unpriced", "old"]
  );
});
