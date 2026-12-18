import assert from "node:assert/strict";
import test from "node:test";

import type { LibraryGame } from "@types";
import { librarySlice, setLibrary } from "./library-slice.js";

const game = (id: string, title = id) => ({ id, title }) as LibraryGame;
const reduce = librarySlice.reducer;

test("setLibrary keeps references for games that did not change", () => {
  const first = reduce(undefined, setLibrary([game("a"), game("b")]));
  assert.equal(first.hasLoaded, true);

  const same = reduce(first, setLibrary([game("a"), game("b")]));
  assert.equal(same, first);

  const edited = reduce(first, setLibrary([game("a"), game("b", "new")]));
  assert.equal(edited.value[0], first.value[0]);
  assert.equal(edited.value[1].title, "new");

  const reordered = reduce(first, setLibrary([game("b"), game("a")]));
  assert.deepEqual(
    reordered.value.map(({ id }) => id),
    ["b", "a"]
  );
  assert.equal(reduce(first, setLibrary([game("a")])).value.length, 1);
});
