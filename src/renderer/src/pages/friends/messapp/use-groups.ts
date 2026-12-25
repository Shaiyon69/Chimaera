import { useCallback, useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchGroups, onChatEvent, type ChatGroup } from "./api";
import { onReturn } from "./on-return";

/** The signed-in user's group chats; null until loaded, or when the server has none to offer. */
export function useGroups(userId: string | null) {
  const [groups, setGroups] = useState<ChatGroup[] | null>(null);

  const userRef = useRef(userId);

  // A failed refresh keeps the last list; the friends list already reports the network.
  const refreshGroups = useCallback(async () => {
    try {
      const next = await fetchGroups();
      // The answer may be for a user who signed out meanwhile.
      if (userRef.current === userId) setGroups(next);
    } catch (err) {
      logger.error("Failed to load groups", err);
    }
  }, [userId]);

  useEffect(() => {
    userRef.current = userId;
    setGroups(null);
    if (!userId) return;

    void refreshGroups();
    const refresh = () => void refreshGroups();
    const stop = onChatEvent((event) => {
      if (event === "chat_groups") refresh();
    });
    // Catches a change the socket missed.
    const stopReturn = onReturn(refresh);
    return () => {
      stop();
      stopReturn();
    };
  }, [userId, refreshGroups]);

  return { groups, refreshGroups };
}
