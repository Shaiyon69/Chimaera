import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { hasEncryptedChats, isAndroidApp, isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import {
  fetchDmMembers,
  fetchFriends,
  fetchGroups,
  fetchLastMessage,
  blockedList,
  isBlocked,
  subscribeToInbox,
  useBlockedIds,
  type DmMessage,
  type MessappProfile,
} from "./api";
import { playReceived } from "./chat-sounds";
import { chatToken } from "./e2ee-chat";
import { groupTitle } from "./groups-core";
import { klipyGif } from "./klipy-core";
import { mentions } from "./mentions-core";
import { readMuted } from "./muted-chats";
import { announces } from "./muted-core";
import { getMyStatus } from "./my-status";
import { shownName } from "./profile-merge";
import { isPushRegistered, showChatToast, useChatPush } from "./push";
import { dmPeerRooms } from "./recency";
import { fetchChannelNotice } from "./servers";
import type { ChannelEvent } from "./servers-core";
import { announceRooms } from "./synced-rooms";
import { useMessappUserId } from "./use-messapp";
import {
  initUnread,
  isWatching,
  markViewedRead,
  recordMessage,
  resetUnread,
  setChats,
  type ChatInfo,
} from "./unread";
import type { LatestMessage } from "./unread-core";

let catchUp: (() => Promise<void>) | null = null;

/** Looks for messages the live connection missed. They count as unread, without a notification. */
export const refreshInbox = async () => catchUp?.();

type InboxMessage = DmMessage & { dm_room_id: string };

/**
 * Keeps unread state current app-wide and raises a toast for new messages.
 * The toast says who sent what kind of message, never the text; in a group it also says when
 * you were mentioned.
 */
export function useDmInbox() {
  const userId = useMessappUserId();
  const { t } = useTranslation("messapp");
  useChatPush(userId, useBlockedIds());

  // The subscription outlives renders; it reads this through a ref.
  const latestRef = useRef(t);
  useEffect(() => {
    latestRef.current = t;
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
    let myNameIn = new Map<string, string>();
    let people = new Map<string, MessappProfile>();

    const loadRooms = async () => {
      const [members, friends, groups] = await Promise.all([
        fetchDmMembers(),
        fetchFriends(userId),
        fetchGroups(userId),
      ]);
      const roomOfPeer = dmPeerRooms(members, userId);

      people = new Map(
        [...(groups ?? []).flatMap((group) => group.members), ...friends].map(
          ({ profile }) => [profile.id, profile]
        )
      );
      peerOfRoom = new Map();
      chats = new Map();
      myNameIn = new Map(
        (groups ?? []).flatMap((group) => {
          const me = group.members.find((m) => m.profile.id === userId);
          return me ? [[group.id, me.profile.username] as const] : [];
        })
      );
      for (const { friendship, profile } of friends) {
        const room = roomOfPeer.get(profile.id);
        if (friendship.status !== "accepted" || !room) continue;
        peerOfRoom.set(room, profile.id);
        chats.set(profile.id, { name: shownName(profile), isGroup: false });
      }
      for (const group of groups ?? []) {
        peerOfRoom.set(group.id, group.id);
        chats.set(group.id, {
          name: groupTitle(group, userId, latestRef.current("group")),
          isGroup: true,
        });
      }
      if (!cancelled) setChats(chats);
    };

    // A group is not in `people`, so its messages show who sent them.
    const pictureOf = (peer: string, senderId: string) =>
      (people.get(peer) ?? people.get(senderId))?.avatar_url;

    /** What a message is, for its toast. Only this device can read it. */
    const describe = async (peer: string, message: InboxMessage) => {
      if (!hasEncryptedChats) return "sent_message";
      const username = myNameIn.get(peer);
      try {
        const token = await chatToken();
        if (chats.get(peer)?.isGroup) {
          // The group's room key can arrive through the mailbox.
          const rooms: string[] = await window.electron.chatSync(token);
          if (await window.electron.chatGroupSync(token, peer))
            rooms.push(peer);
          // This took the messages, so an open chat must hear of them here.
          if (rooms.length) announceRooms(rooms);
        }
        const preview = await window.electron.chatPreview(
          token,
          message.dm_room_id,
          message.id
        );
        if (preview && username && mentions(preview.text, username))
          return "mentioned_you";
        if (klipyGif(preview?.text)) return "sent_gif";
        return `sent_${preview?.kind ?? "message"}` as const;
      } catch (err) {
        logger.error("Failed to read a message for its notification", err);
        return "sent_message";
      }
    };

    const notify = async (peer: string, message: InboxMessage) => {
      if (getMyStatus() === "dnd") return;
      const action = await describe(peer, message);
      if (cancelled) return;
      if (!announces(readMuted(userId).includes(peer), action)) return;
      const translate = latestRef.current;
      const chat = chats.get(peer);
      const sender = people.get(message.profile_id);
      const name = sender ? shownName(sender) : (chat?.name ?? "");
      await raise({
        room: message.dm_room_id,
        senderId: message.profile_id,
        name,
        picture: sender?.avatar_url ?? undefined,
        group: chat?.isGroup ? chat.name : undefined,
        action: translate(action),
        groupLine: translate("sent_in_group", {
          name,
          action: translate(action),
        }),
      });
    };

    const raise = async (toast: Parameters<typeof showChatToast>[0]) => {
      // shortcut: no notification on the website, only the sound, until it has its own
      if (isWebsite) return playReceived();
      try {
        await showChatToast(toast);
        // Windows and Android play their own sound with a notification.
        if (window.electron.platform === "linux" && !isAndroidApp)
          playReceived();
      } catch (err) {
        logger.error("Failed to show message notification", err);
      }
    };

    const notifyChannel = async ({ id, channelId, deleted }: ChannelEvent) => {
      const isQuiet = () =>
        cancelled ||
        getMyStatus() === "dnd" ||
        isWatching(channelId) ||
        // In the background Android already shows the push.
        (document.hidden && isPushRegistered());
      if (deleted || isQuiet()) return;
      try {
        const notice = await fetchChannelNotice(userId, id);
        // The channel may have been opened meanwhile.
        if (!notice || isQuiet()) return;
        const translate = latestRef.current;
        const { action, sender, place } = notice;
        const name = shownName(sender);
        await raise({
          room: channelId,
          isChannel: true,
          senderId: sender.id,
          name,
          picture: sender.avatar_url ?? undefined,
          group: place,
          action: translate(action),
          groupLine: translate("sent_in_group", {
            name,
            action: translate(action),
          }),
        });
      } catch (err) {
        logger.error("Failed to announce a channel message", err);
      }
    };

    (async () => {
      // Subscribed before the first load, so a message that lands meanwhile waits here
      // instead of being missed.
      let start = () => {};
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      const onChat = async (message: InboxMessage) => {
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

        // Someone blocked can still write in a shared group.
        if (isBlocked(message.profile_id)) return;
        const isNew = recordMessage(peer, {
          createdAt: message.created_at,
          mine: message.profile_id === userId,
          picture: pictureOf(peer, message.profile_id),
        });
        // In the background Android already shows the push.
        if (isNew && !(document.hidden && isPushRegistered())) {
          await notify(peer, message);
        } else if (
          message.profile_id !== userId &&
          isWatching(peer) &&
          getMyStatus() !== "dnd" &&
          !readMuted(userId).includes(peer)
        ) {
          // No notification for the chat on screen, only its sound.
          // Only real messages get here: reactions, edits and pins make no `messages` row, and
          // membership lines are not of Chimaera's origin.
          playReceived();
        }
      };
      unsubscribe = subscribeToInbox(
        userId,
        (message) => void onChat(message),
        (message) => void notifyChannel(message)
      );

      let ready = false;
      const load = async () => {
        await loadRooms();

        // As for live messages: someone blocked does not make a group unread.
        const blocked = blockedList();
        const newest = new Map<string, LatestMessage>();
        await Promise.all(
          [...peerOfRoom].map(async ([room, peer]) => {
            const message = await fetchLastMessage(room, blocked);
            if (message) {
              newest.set(peer, {
                createdAt: message.created_at,
                mine: message.profile_id === userId,
                picture: pictureOf(peer, message.profile_id),
              });
            }
          })
        );
        if (cancelled) return;
        if (ready) {
          newest.forEach((message, peer) => recordMessage(peer, message));
          return;
        }
        initUnread(userId, newest);
        ready = true;
        start();
      };
      catchUp = load;
      await load();
    })().catch((err) => logger.error("Failed to start DM inbox", err));

    window.addEventListener("focus", markViewedRead);

    return () => {
      cancelled = true;
      catchUp = null;
      unsubscribe?.();
      window.removeEventListener("focus", markViewedRead);
    };
  }, [userId]);
}
