import { useEffect, useState } from "react";
import type { HowLongToBeatCategory, LibraryGame } from "@types";
import { logger } from "@renderer/logger";
import { mainStoryHours } from "@renderer/pages/library/smart-collections-core";
import { gameGenreKey } from "./use-game-genres";

const STORAGE_KEY = "game-lengths";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const BATCH = 6;

type Lengths = Record<string, { hours: number | null; at: number }>;

const readLengths = (): Lengths => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
  } catch {
    return {};
  }
};

/** Main-story hours per Steam game, keyed by `gameGenreKey`; fetched a few at a time once `enabled`. */
export function useGameLengths(games: LibraryGame[], enabled: boolean) {
  const [lengths, setLengths] = useState(readLengths);

  useEffect(() => {
    if (!enabled) return;
    let isStale = false;
    const load = async () => {
      const known = readLengths();
      const missing = games.filter((game) => {
        const entry = known[gameGenreKey(game)];
        return game.shop === "steam" && !(entry?.at > Date.now() - TTL_MS);
      });
      for (
        let i = 0;
        i < missing.length && !isStale && navigator.onLine;
        i += BATCH
      ) {
        const batch = await Promise.all(
          missing.slice(i, i + BATCH).map(async (game) => {
            // A failed request reads as undefined and is asked again next visit.
            const categories = await window.electron.hydraApi
              .get<
                HowLongToBeatCategory[] | null
              >(`/games/${game.shop}/${game.objectId}/how-long-to-beat`, { needsAuth: false })
              .catch(() => undefined);
            if (categories === undefined) return [];
            const hours = mainStoryHours(
              Array.isArray(categories) ? categories : null
            );
            return [[gameGenreKey(game), { hours, at: Date.now() }]];
          })
        );
        const next = { ...readLengths(), ...Object.fromEntries(batch.flat()) };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        if (!isStale) setLengths(next);
      }
    };
    load().catch((error) => logger.error("Failed to load game lengths", error));
    return () => {
      isStale = true;
    };
  }, [games, enabled]);

  return lengths;
}
