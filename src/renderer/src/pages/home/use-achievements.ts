import { useEffect, useState } from "react";
import type { GameShop, UserAchievement } from "@types";
import { isAndroidApp } from "@renderer/device";
import { logger } from "@renderer/logger";

const NONE: UserAchievement[] = [];

/** The game's achievements, newest unlock first. Empty on the phone, which only has the counts. */
export function useAchievements(
  shop: GameShop | undefined,
  objectId: string | undefined
) {
  const [loaded, setLoaded] = useState({ shop, objectId, list: NONE });

  useEffect(() => {
    if (isAndroidApp || !shop || !objectId) return;

    let live = true;
    // An unlock that lands while the first list loads is newer than that list.
    let updated = false;
    window.electron
      .getUnlockedAchievements(objectId, shop)
      .then((list) => live && !updated && setLoaded({ shop, objectId, list }))
      .catch((error) => logger.error("Failed to load achievements", error));
    const unsubscribe = window.electron.onUpdateAchievements(
      objectId,
      shop,
      (list) => {
        updated = true;
        setLoaded({ shop, objectId, list });
      }
    );
    return () => {
      live = false;
      unsubscribe();
    };
  }, [shop, objectId]);

  // Never the last game's list, not even for one render.
  return loaded.shop === shop && loaded.objectId === objectId
    ? loaded.list
    : NONE;
}
