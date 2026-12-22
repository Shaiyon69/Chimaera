import assert from "node:assert/strict";
import { it } from "node:test";
import type { LibraryGame } from "@types";
import { asOnPc, isPcOnly, pcOnlyGames } from "./pc-library-core.js";

const game = (objectId: string, extra: Partial<LibraryGame> = {}) =>
  ({
    id: `steam:${objectId}`,
    shop: "steam",
    objectId,
    title: objectId,
    ...extra,
  }) as LibraryGame;

const row = (object_id: string) => ({
  profile_id: "u",
  shop: "steam",
  object_id,
  title: `Game ${object_id}`,
  icon_url: null,
  playtime_ms: 60_000,
  last_played_at: null,
  achievements_unlocked: null,
  achievements_total: null,
});

it("answers installed for the PC, not for the phone", () => {
  const stale = game("1", {
    executablePath: "C:/a.exe",
    installedSizeInBytes: 5,
  });
  const gone = asOnPc(stale, new Set(["steam:2"]));
  assert.equal(gone.executablePath, null);
  assert.equal(gone.installedSizeInBytes, null);
  assert.ok(asOnPc(game("2"), new Set(["steam:2"])).executablePath);
  assert.equal(asOnPc(stale, null).executablePath, null);
});

it("adds only the PC games the phone does not have, linked copies included", () => {
  const linked = [
    { shop: "steam", objectId: "2" },
  ] as LibraryGame["linkedGames"];
  const extra = pcOnlyGames(
    [row("1"), row("2"), row("3")],
    [game("1", { linkedGames: linked })]
  );
  assert.deepEqual(
    extra.map(({ title, playTimeInMilliseconds }) => [
      title,
      playTimeInMilliseconds,
    ]),
    [["Game 3", 60_000]]
  );
  assert.ok(isPcOnly(extra[0]));
  assert.ok(!isPcOnly(game("1")));
});
