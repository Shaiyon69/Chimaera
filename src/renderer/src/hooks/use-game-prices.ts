import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { GamePriceEntry } from "@types";
import { logger } from "@renderer/logger";
import { createPriceLoader } from "./prices-core";
import { usePriceRegion } from "./use-price-region";

const loader = createPriceLoader((ids) =>
  window.electron.getGamePrices(ids).catch((error) => {
    logger.error("Failed to load game prices", error);
    throw error;
  })
);

window.addEventListener("online", loader.retryFailed);

let loadedRegion: string | null = null;

function useRequestPrices(objectIds: string[]) {
  const key = objectIds.join(",");
  // key stands in for objectIds, which callers rebuild every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => loader.request(objectIds), [key]);
  const region = usePriceRegion();
  useEffect(() => {
    if (!region || region === loadedRegion) return;
    // The first region seen is the one the first prices were asked in.
    if (loadedRegion) loader.refresh();
    loadedRegion = region;
  }, [region]);
  return key;
}

/** Steam prices for these Steam app ids, shared and batched across every caller. */
export function useGamePrices(objectIds: string[]) {
  const key = useRequestPrices(objectIds);
  const version = useSyncExternalStore(loader.subscribe, loader.version);
  // version changes when the loader caches new prices, so the map is rebuilt.
  return useMemo(() => {
    const prices: Record<string, GamePriceEntry | undefined> = {};
    for (const id of key.split(",")) if (id) prices[id] = loader.get(id);
    return prices;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version]);
}

export function useGamePrice(objectId: string | null | undefined) {
  useRequestPrices(objectId ? [objectId] : []);
  // The entry itself, not the version: a grid's cards must not all re-render per price batch.
  return useSyncExternalStore(loader.subscribe, () =>
    objectId ? loader.get(objectId) : undefined
  );
}
