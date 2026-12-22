import assert from "node:assert/strict";
import { it } from "node:test";
import { groupFriendsByGame } from "./friends-playing-core.js";

it("groups friends by shop and game, and skips those not playing", () => {
  const steam = { shop: "steam", objectId: "10" };
  const games = groupFriendsByGame([
    { name: "Ana", playing: steam },
    { name: "Ben", playing: null },
    { name: "Cy", playing: { shop: "launchbox", objectId: "10" } },
    { name: "Dee", playing: steam },
  ]);

  assert.deepEqual(
    [...games],
    [
      ["steam-10", ["Ana", "Dee"]],
      ["launchbox-10", ["Cy"]],
    ]
  );
});
