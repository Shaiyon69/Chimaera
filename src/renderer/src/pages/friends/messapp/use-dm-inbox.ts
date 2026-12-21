import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { logger } from "@renderer/logger";

import {
  fetchDmMembers,
  fetchFriends,
  fetchGroups,
  fetchLastMessage,
  subscribeToInbox,
} from "./api";
import { groupTitle } from "./groups-core";
import { shownName } from "./profile-merge";
import { dmPeerRooms } from "./recency";
import { useMessappUserId } from "./use-messapp";
import {
  initUnread,
  markViewedRead,
  recordMessage,
  resetUnread,
  setChats,
  type ChatInfo,
} from "./unread";
import type { LatestMessage } from "./unread-core";

/**
 * Keeps unread state current app-wide and raises a toast for new DMs.
 * The toast names the sender only: messages are end-to-end encrypted and the
 * key may not be loaded here.
 */
export function useDmInbox() {
  const userId = useMessappUserId();
  const navigate = useNavigate();
  const { t } = useTranslation("messapp");

  // The subscription outlives renders; it reads these through a ref.
  const latestRef = useRef({ navigate, t });
  useEffect(() => {
    latestRef.current = { navigate, t };
  });

  useEffect(() => {
    if (!userId) {
      resetUnread();
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    // room id → peer id, and peer id → name and kind, for accepted friends.
    // A group is its own peer: its room id stands in for the peer id.
    let peerOfRoom = new Map<string, string>();
    let chats = new Map<string, ChatInfo>();

    const loadRooms = async () => {
      const [members, friends, groups] = await Promise.all([
        fetchDmMembers(),
        fetchFriends(userId),
        fetchGroups(),
      ]);
      const roomOfPeer = dmPeerRooms(members, userId);

      peerOfRoom = new Map();
      chats = new Map();
      for (const { friendship, profile } of friends) {
        const room = roomOfPeer.get(profile.id);
        if (friendship.status !== "accepted" || !room) continue;
        peerOfRoom.set(room, profile.id);
        chats.set(profile.id, { name: shownName(profile), isGroup: false });
      }
      for (const group of groups ?? []) {
        peerOfRoom.set(group.id, group.id);
        chats.set(group.id, {
          name: groupTitle(group, userId, latestRef.current.t("group")),
          isGroup: true,
        });
      }
      if (!cancelled) setChats(chats);
    };

    const notify = (peer: string) => {
      const { navigate: go, t: translate } = latestRef.current;
      try {
        const toast = new Notification(chats.get(peer)?.name ?? "", {
          body: translate(
            chats.get(peer)?.isGroup ? "new_group_message" : "new_message"
          ),
        });
        toast.onclick = () => {
          window.focus();
          go(`/friends?chat=${peer}`);
        };
      } catch (err) {
        logger.error("Failed to show message notification", err);
      }
    };

    (async () => {
      // Subscribed before the first load, so a message that lands meanwhile waits here
      // instead of being missed.
      let start = () => {};
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      unsubscribe = subscribeToInbox(userId, async (message) => {
        await started;
        if (cancelled) return;
        // An unknown room is usually a friend accepted, or a group joined, since the last load.
        if (!peerOfRoom.has(message.dm_room_id)) {
          await loadRooms().catch((err) =>
            logger.error("Failed to refresh DM rooms", err)
          );
        }
        const peer = peerOfRoom.get(message.dm_room_id);
        if (cancelled || !peer) return;

        const isNew = recordMessage(peer, {
          createdAt: message.created_at,
          mine: message.profile_id === userId,
        });
        if (isNew) notify(peer);
      });

      await loadRooms();

      const newest = new Map<string, LatestMessage>();
      await Promise.all(
        [...peerOfRoom].map(async ([room, peer]) => {
          const message = await fetchLastMessage(room);
          if (message) {
            newest.set(peer, {
              createdAt: message.created_at,
              mine: message.profile_id === userId,
            });
          }
        })
      );
      if (cancelled) return;
      initUnread(userId, newest);
      start();
    })().catch((err) => logger.error("Failed to start DM inbox", err));

    window.addEventListener("focus", markViewedRead);

    return () => {
      cancelled = true;
      unsubscribe?.();
      window.removeEventListener("focus", markViewedRead);
    };
  }, [userId]);
}
