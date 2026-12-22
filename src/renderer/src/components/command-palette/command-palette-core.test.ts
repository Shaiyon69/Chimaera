import assert from "node:assert/strict";
import { test } from "node:test";
import { searchEntries } from "./command-palette-core.js";

const entries = [
  "Half-Life 2",
  "Settings",
  "Pokémon Red",
  "Life is Strange",
].map((label) => ({ id: label, label }));
const labels = (query: string, limit = 10) =>
  searchEntries(entries, query, limit).map((entry) => entry.label);

test("a label that starts with the query comes first", () => {
  assert.deepEqual(labels("life"), ["Life is Strange", "Half-Life 2"]);
});

test("words match in any order and accents do not matter", () => {
  assert.deepEqual(labels("red pokemon"), ["Pokémon Red"]);
  assert.deepEqual(labels("life zelda"), []);
});

test("an empty query lists the first entries", () => {
  assert.deepEqual(labels("  ", 2), ["Half-Life 2", "Settings"]);
});
