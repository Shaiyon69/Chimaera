import assert from "node:assert/strict";
import { test } from "node:test";
import type { LibraryGame } from "@types";
import { inSmartCollection, mainStoryHours } from "./smart-collections-core.js";

const game = (values: Partial<LibraryGame>) =>
  ({
    playTimeInMilliseconds: 0,
    lastTimePlayed: null,
    ...values,
  }) as LibraryGame;
const main = (duration: string) =>
  mainStoryHours([{ title: "Main Story", duration, accuracy: "100" }]);

test("reads HowLongToBeat durations", () => {
  assert.equal(main("8½ Hours"), 8.5);
  assert.equal(main("73 Hours"), 73);
  assert.equal(main("30 Mins"), 0.5);
  assert.equal(main("½ Hours"), 0.5);
  assert.equal(main("--"), null);
  assert.equal(mainStoryHours(null), null);
});

test("sorts games into smart collections", () => {
  const yes = () => true;
  const no = () => false;
  assert.ok(inSmartCollection(game({}), "__unplayed__", yes, null));
  assert.ok(!inSmartCollection(game({}), "__unplayed__", no, null));
  assert.ok(
    !inSmartCollection(
      game({ steamPlayTimeInMilliseconds: 5 }),
      "__unplayed__",
      yes,
      null
    )
  );
  assert.ok(inSmartCollection(game({}), "__short__", yes, 8.5));
  assert.ok(!inSmartCollection(game({}), "__short__", yes, 10));
  assert.ok(!inSmartCollection(game({}), "__short__", yes, undefined));
  const dropped = game({ backlogStatus: "dropped" });
  assert.ok(inSmartCollection(dropped, "__dropped__", yes, null));
  assert.ok(!inSmartCollection(dropped, "__playing__", yes, null));
});
