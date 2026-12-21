import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  friendLibraryPage,
  friendStats,
  toFriendProfile,
} from "./friend-profile-core.js";
import type { LibraryRow } from "./library-sync-core.js";

const row = (id: string, over: Partial<LibraryRow> = {}): LibraryRow => ({
  profile_id: "f1",
  shop: "steam",
  object_id: id,
  title: `Game ${id}`,
  icon_url: "https://cdn.example/icon.png",
  playtime_ms: 0,
  last_played_at: null,
  achievements_unlocked: null,
  achievements_total: null,
  ...over,
});

const rows = [
  row("1", { playtime_ms: 5_000, last_played_at: "2026-01-01T00:00:00Z" }),
  row("2", { playtime_ms: 9_000, achievements_unlocked: 3 }),
  row("3", { playtime_ms: 1_000, last_played_at: "2026-02-01T00:00:00Z" }),
  row("x", { shop: "launchbox", playtime_ms: 90_000 }),
];
const ids = (games: { objectId: string }[]) => games.map((g) => g.objectId);

describe("friend profile", () => {
  it("sorts, filters by shop and pages the library", () => {
    const page = (sortBy?: string, skip = 0, take = 12) =>
      ids(friendLibraryPage(rows, ["steam"], sortBy, skip, take));

    assert.deepEqual(page("playtime"), ["2", "1", "3"]);
    assert.deepEqual(page("achievementCount")[0], "2");
    assert.deepEqual(page(), ["3", "1", "2"]);
    assert.deepEqual(page("playtime", 1, 1), ["1"]);
  });

  it("sums the stats of the filtered shops", () => {
    const stats = friendStats(rows, ["steam"]);
    assert.equal(stats.libraryCount, 3);
    assert.equal(stats.totalPlayTimeInSeconds.value, 15);
    assert.equal(stats.unlockedAchievementSum, 3);
  });

  it("builds a profile with played games only under recent", () => {
    const profile = toFriendProfile(
      {
        friendship: {
          id: "s",
          sender_id: "me",
          receiver_id: "f1",
          status: "accepted",
        },
        profile: { id: "f1", username: "ann", display_name: null, bio: null },
      } as Parameters<typeof toFriendProfile>[0],
      rows
    );
    assert.equal(profile.displayName, "ann");
    assert.deepEqual(ids(profile.recentGames), ["3", "1"]);
  });
});
