import { useEffect, useState } from "react";
import { logger } from "@renderer/logger";
import { useAppSelector } from "./redux";

/** The Steam store country prices are shown in; null until known. */
export function usePriceRegion() {
  const chosen = useAppSelector(
    (state) => state.userPreferences.value?.priceRegion
  );
  const [fallback, setFallback] = useState<string | null>(null);

  // Nothing chosen: Rust follows the Steam account's country.
  useEffect(() => {
    if (chosen) return;
    const load = () =>
      window.electron
        .getPriceRegion()
        .then(setFallback)
        .catch((error) =>
          logger.error("Failed to load the price region", error)
        );
    void load();
    // A sync is what saves the account's country.
    return window.electron.onSteamSyncFinished(() => void load());
  }, [chosen]);

  return chosen ?? fallback;
}
