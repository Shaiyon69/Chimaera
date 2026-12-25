import type { GameShop, UserGame, UserProfile, UserStats } from "@types";

import type { FriendRow } from "./api";
import type { LibraryRow } from "./library-sync-core";

const RECENT_COUNT = 10;
const STEAM_ART = "https://shared.steamstatic.com/store_item_assets/steam/apps";

/** Where Steam keeps a game's pictures; null for a game of another shop. */
export const steamArt = (shop: string, objectId: string) =>
  shop === "steam" && /^\d+$/.test(objectId)
    ? `${STEAM_ART}/${objectId}`
    : null;

const playedAt = (row: LibraryRow) =>
  row.last_played_at ? new Date(row.last_played_at).getTime() : 0;

const compare: Record<string, (a: LibraryRow, b: LibraryRow) => number> = {
  playtime: (a, b) => b.playtime_ms - a.playtime_ms,
  achievementCount: (a, b) =>
    (b.achievements_unlocked ?? 0) - (a.achievements_unlocked ?? 0),
  playedRecently: (a, b) => playedAt(b) - playedAt(a),
};

/** Friends share one icon per game, so Steam games use Steam's own art. */
export const toUserGame = (row: LibraryRow): UserGame => {
  const art = steamArt(row.shop, row.object_id);
  const cover = art ? `${art}/library_600x900_2x.jpg` : row.icon_url;

  return {
    objectId: row.object_id,
    shop: row.shop as GameShop,
    title: row.title,
    playTimeInSeconds: Math.floor(row.playtime_ms / 1000),
    lastTimePlayed: row.last_played_at ? new Date(row.last_played_at) : null,
    unlockedAchievementCount: row.achievements_unlocked ?? 0,
    achievementCount: row.achievements_total ?? 0,
    achievementsPointsEarnedSum: 0,
    hasManuallyUpdatedPlaytime: false,
    isFavorite: false,
    isPinned: false,
    iconUrl: row.icon_url,
    libraryHeroImageUrl: art ? `${art}/library_hero.jpg` : null,
    libraryImageUrl: cover,
    logoImageUrl: null,
    logoPosition: null,
    coverImageUrl: cover,
    downloadSources: [],
  };
};

export const friendLibraryPage = (
  rows: LibraryRow[],
  shops: string[],
  sortBy: string | undefined,
  skip: number,
  take: number
): UserGame[] =>
  rows
    .filter((row) => shops.includes(row.shop))
    .sort(compare[sortBy ?? ""] ?? compare.playedRecently)
    .slice(skip, skip + take)
    .map(toUserGame);

export const friendStats = (rows: LibraryRow[], shops: string[]): UserStats => {
  const games = rows.filter((row) => shops.includes(row.shop));

  return {
    libraryCount: games.length,
    // A friend's own friends are not readable, so the profile hides this one.
    friendsCount: 0,
    totalPlayTimeInSeconds: {
      value: Math.floor(
        games.reduce((sum, row) => sum + row.playtime_ms, 0) / 1000
      ),
      topPercentile: 0,
    },
    unlockedAchievementSum: games.reduce(
      (sum, row) => sum + (row.achievements_unlocked ?? 0),
      0
    ),
  };
};

export const toFriendProfile = (
  { friendship, profile }: FriendRow,
  rows: LibraryRow[]
): UserProfile => ({
  id: profile.id,
  displayName: profile.display_name || profile.username,
  profileImageUrl: profile.avatar_url ?? null,
  email: null,
  backgroundImageUrl: profile.banner_url ?? null,
  profileVisibility: "FRIENDS",
  souvenirsVisibility: "PRIVATE",
  libraryGames: [],
  recentGames: rows
    .filter((row) => row.last_played_at)
    .sort(compare.playedRecently)
    .slice(0, RECENT_COUNT)
    .map(toUserGame),
  friends: [],
  totalFriends: 0,
  relation: {
    AId: friendship.sender_id,
    BId: friendship.receiver_id,
    status: "ACCEPTED",
  },
  currentGame: null,
  bio: profile.bio ?? "",
  // Achievement sorting is free here, as on the local profile.
  hasActiveSubscription: true,
  canReceiveCloudGift: false,
  karma: 0,
  quirks: { backupsPerGameLimit: 0 },
  badges: [],
  hasCompletedWrapped2025: false,
});
