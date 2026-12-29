import { useCallback, useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchGroups, onChatEvent, type ChatGroup } from "./api";
import { readList, writeList } from "./list-cache";
import { onReturn } from "./on-return";

/**
 * The signed-in user's group chats, the last known ones first; null until loaded, or when the
 * server has none to offer.
 */
export function useGroups(userId: string | null) {
  const [groups, setGroups] = useState<ChatGroup[] | null>(null);

  const userRef = useRef(userId);
  const askedRef = useRef(0);
  const shownRef = useRef(0);

  // A failed refresh keeps the last list; the friends list already reports the network.
  const load = useCallback(
    async (fetch: (userId: string) => Promise<ChatGroup[] | null>) => {
      if (!userId) return;
      const asked = ++askedRef.current;
      try {
        const next = await fetch(userId);
        // The answer may be for a user who signed out meanwhile, or older than the one shown.
        if (userRef.current !== userId || asked < shownRef.current) return;
        shownRef.current = asked;
        setGroups(next);
        writeList("groups", userId, next);
      } catch (err) {
        logger.error("Failed to load groups", err);
      }
    },
    [userId]
  );

  // Called after a change, so it must not share a request sent before it.
  const refreshGroups = useCallback(() => load(fetchGroups.fresh), [load]);

  useEffect(() => {
    userRef.current = userId;
    setGroups(userId ? readList<ChatGroup[]>("groups", userId) : null);
    if (!userId) return;

    void load(fetchGroups);
    const stop = onChatEvent((event) => {
      if (event === "chat_groups") void refreshGroups();
    });
    // Catches a change the socket missed.
    const stopReturn = onReturn(() => void load(fetchGroups));
    return () => {
      stop();
      stopReturn();
    };
  }, [userId, load, refreshGroups]);

  return { groups, refreshGroups };
}
