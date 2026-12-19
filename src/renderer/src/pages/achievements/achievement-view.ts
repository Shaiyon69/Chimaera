import type { UserAchievement } from "@types";

export type AchievementFilter = "all" | "unlocked" | "locked";
export type AchievementSort = "default" | "rarest" | "name";

export const hasRarity = (achievements: UserAchievement[]) =>
  achievements.some((a) => a.globalUnlockPercentage != null);

/** The shown achievements. "default" keeps the incoming order: newest unlocks, then locked ones. */
export const viewAchievements = (
  achievements: UserAchievement[],
  filter: AchievementFilter,
  sort: AchievementSort,
  query: string
) => {
  const needle = query.trim().toLowerCase();
  // hiddenDescription stays out of the search: a match would spoil it.
  const shown = achievements.filter(
    (a) =>
      (filter === "all" || a.unlocked === (filter === "unlocked")) &&
      `${a.displayName}\n${a.description ?? ""}`.toLowerCase().includes(needle)
  );
  if (sort === "name") {
    shown.sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  if (sort === "rarest") {
    shown.sort(
      (a, b) =>
        (a.globalUnlockPercentage ?? 101) - (b.globalUnlockPercentage ?? 101)
    );
  }
  return shown;
};
