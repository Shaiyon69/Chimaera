import { test } from "node:test";
import assert from "node:assert/strict";
import type { CatalogueSearchResult } from "@types";
import { appendGames, pickWideCards } from "./catalogue-core.js";

const game = (id: string, acclaimed = false, art: string | null = "a.jpg") =>
  ({ id, acclaimed, libraryImageUrl: art }) as CatalogueSearchResult;

test("wide cards keep four small cards between them", () => {
  const games = ["a", "b", "c", "d", "e", "f", "g"].map((id) => game(id, true));
  assert.deepEqual([...pickWideCards(games)], ["a", "f"]);
});

test("only acclaimed games with a picture go wide", () => {
  const games = [game("a"), game("b", true, null), game("c", true)];
  assert.deepEqual([...pickWideCards(games)], ["c"]);
});

test("the next page never changes cards already shown", () => {
  const first = [game("a"), game("b", true), game("c", true)];
  const both = appendGames(first, [game("c", true), game("d", true)]);
  assert.deepEqual(
    both.map(({ id }) => id),
    ["a", "b", "c", "d"]
  );
  assert.deepEqual([...pickWideCards(first)], [...pickWideCards(both)]);
});
