import assert from "node:assert/strict";
import { test } from "node:test";
import type { LibraryGame } from "@types";
import { applyLibraryOrder, moveInOrder } from "./library-order.js";

const games = (...ids: string[]) => ids.map((id) => ({ id }) as LibraryGame);
const ids = (list: LibraryGame[]) => list.map((game) => game.id);

test("placed games come first and new games keep the incoming order", () => {
  assert.deepEqual(
    ids(applyLibraryOrder(games("a", "b", "c", "d"), ["c", "gone", "a"])),
    ["c", "a", "b", "d"]
  );
  assert.deepEqual(ids(applyLibraryOrder(games("b", "a"))), ["b", "a"]);
});

test("a move lands below the target going down and above it going up", () => {
  const order = ["a", "b", "c", "d"];
  assert.deepEqual(moveInOrder(order, "a", "c"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveInOrder(order, "d", "b"), ["a", "d", "b", "c"]);
  assert.deepEqual(moveInOrder(order, "a", "missing"), order);
});
