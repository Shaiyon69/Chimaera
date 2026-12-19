export type GameShop = "steam" | "custom" | "launchbox";

export type ShortcutLocation = "desktop" | "start_menu";

export interface UnlockedAchievement {
  name: string;
  unlockTime: number;
  hardcoreUnlockTime?: number | null;
  imageKey?: string | null;
}

export interface SteamAchievement {
  name: string;
  displayName: string;
  description?: string;
  icon: string;
  icongray: string;
  hidden: boolean;
  points?: number;
  /** Share of players who unlocked it, 0 to 100. */
  globalUnlockPercentage?: number | null;
}

export interface UserAchievement extends SteamAchievement {
  unlocked: boolean;
  unlockTime: number | null;
  hardcoreUnlockTime?: number | null;
  source?: "steam" | "retroachievements";
  /** Set instead of `description` on a locked hidden achievement. */
  hiddenDescription?: string;
  imageUrl?: string | null;
}
