import { isAndroidApp } from "./device";

/** Pages outside the dock, split into their own chunks. */
export const pageLoaders = {
  gameDetails: () => import("./pages/game-details/game-details"),
  settings: () => import("./pages/settings/settings"),
  friends: () => import("./pages/friends/friends"),
  modManager: () => import("./pages/mod-manager/mod-manager"),
  signIn: () => import("./pages/friends/sign-in"),
  profile: () => import("./pages/profile/profile"),
  achievements: () => import("./pages/achievements/achievements"),
  notifications: () => import("./pages/notifications/notifications"),
  stats: () => import("./pages/stats/stats"),
  screenshots: () => import("./pages/screenshots/screenshots"),
  wishlist: () => import("./pages/wishlist/wishlist"),
};

/** Fetches every page ahead of time, one by one, so a first visit does not start blank. */
export const preloadPages = async () => {
  for (const [page, load] of Object.entries(pageLoaders)) {
    // The phone has no way into the mod manager.
    if (isAndroidApp && page === "modManager") continue;
    // Opening the page tries again and reports the error.
    await load().catch(() => undefined);
  }
};
