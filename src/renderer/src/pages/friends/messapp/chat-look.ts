import { useCallback, useEffect, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchLook, onRoomLook, saveLook } from "./api";
import { normalizeLook, type ChatLook } from "./chat-look-core";

/** The last look each chat had, so opening it again doesn't flash the default colors. */
const shownLooks = new Map<string, ChatLook>();

/** The chat's shared colors and wallpaper; a change by anyone in it shows at once. */
export function useChatLook(cacheKey: string, roomId: string | null) {
  const [look, setLook] = useState<ChatLook>(
    () => shownLooks.get(cacheKey) ?? normalizeLook({})
  );

  const show = useCallback(
    (next: ChatLook) => {
      shownLooks.set(cacheKey, next);
      setLook(next);
    },
    [cacheKey]
  );

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;
    fetchLook(roomId)
      .then((row) => {
        if (!cancelled) show(normalizeLook(row));
      })
      .catch((err) => logger.error("Failed to load chat theme", err));
    const stop = onRoomLook((row) => {
      if (row.id !== roomId) return;
      // It beats the load above, which may have started before the change.
      cancelled = true;
      show(normalizeLook(row));
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [roomId, show]);

  /** Shows the change at once and puts the old look back if the server refuses. */
  const changeLook = async (change: Partial<ChatLook>) => {
    if (!roomId) return;
    const next = { ...look, ...change };
    show(next);
    try {
      await saveLook(roomId, change);
    } catch (err) {
      if (shownLooks.get(cacheKey) === next) show(look);
      // Another change may have landed meanwhile, so the server has the last word.
      fetchLook(roomId)
        .then((row) => show(normalizeLook(row)))
        .catch((e) => logger.error("Failed to reload chat theme", e));
      throw err;
    }
  };

  return { look, changeLook };
}
