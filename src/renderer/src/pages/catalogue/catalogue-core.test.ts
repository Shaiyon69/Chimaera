import { test } from "node:test";
import assert from "node:assert/strict";
import type { CatalogueSearchResult } from "@types";
import { appendGames, pickWideCards } from "./catalogue-core.js";

const game = (id: string, acclaimed = false, art: string | null = "a.jpg") =>
  ({ id, acclaimed, libraryImageUrl: art }) as CatalogueSearchResult;

test("wide cards keep four small cards between them", () => {
  const games = ["a", "b", "c", "d", "e", "f", "g"].map((id) => game(id, true));
  assert.deepEqual([...pickWideCards(games, 4)], ["a", "f"]);
});

test("the first game with a picture goes wide", () => {
  const games = [game("a", true, null), game("b"), game("c", true)];
  assert.deepEqual([...pickWideCards(games, 4)], ["b"]);
});

test("a game that is not acclaimed waits twice as long", () => {
  const games = [..."abcdefghij"].map((id) => game(id));
  assert.deepEqual([...pickWideCards(games, 4)], ["a", "j"]);
});

test("the next page never changes cards already shown", () => {
  const first = [game("a"), game("b", true), game("c", true)];
  const both = appendGames(first, [game("c", true), game("d", true)]);
  assert.deepEqual(
    both.map(({ id }) => id),
    ["a", "b", "c", "d"]
  );
  assert.deepEqual([...pickWideCards(first, 4)], [...pickWideCards(both, 4)]);
});
