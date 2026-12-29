import { useEffect, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchDmMembers, fetchLastMessage, type FriendRow } from "./api";
import { decryptDm, type DmKeyring } from "./dm-crypto";
import { hasEncryptedChats } from "@renderer/device";
import { chatToken } from "./e2ee-chat";
import { readHidden } from "./hidden-messages";
import { dmPeerRooms, type LastMessage } from "./recency";

const parseKey = (raw: string | null): JsonWebKey | null => {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

// Who was messaged when, kept between sessions so the list opens in its real order instead of
// reshuffling once messages load. Only peer ids and times: never message text.
const orderKey = (userId: string) => `messapp-dm-order:${userId}`;

const readOrder = (userId: string | null) => {
  const order = new Map<string, LastMessage>();
  if (!userId) return order;
  try {
    const raw = JSON.parse(localStorage.getItem(orderKey(userId)) ?? "{}");
    for (const [peer, createdAt] of Object.entries(raw)) {
      if (typeof createdAt === "string") {
        order.set(peer, { createdAt, mine: false, text: null, cached: true });
      }
    }
  } catch {
    // No remembered order: the list sorts once messages load, as before.
  }
  return order;
};

const writeOrder = (userId: string, last: Map<string, LastMessage>) => {
  try {
    localStorage.setItem(
      orderKey(userId),
      JSON.stringify(
        Object.fromEntries([...last].map(([peer, m]) => [peer, m.createdAt]))
      )
    );
  } catch {
    // Storage off: only the first paint is affected.
  }
};

/**
 * The newest message with each accepted friend, for list order and previews.
 * `refreshKey` re-reads after activity in the open chat; conversations that
 * aren't open have no subscription, so they catch up on the next load.
 */
export function useLastMessages(
  userId: string | null,
  friends: FriendRow[],
  keyring: DmKeyring | null,
  refreshKey: number
) {
  const [last, setLast] = useState<Map<string, LastMessage>>(() =>
    readOrder(userId)
  );

  const accepted = friends.filter((f) => f.friendship.status === "accepted");
  const signature = accepted.map((f) => f.profile.id).join(",");

  useEffect(() => {
    if (!userId || !signature) return;
    // Sign-in can finish after the first render; seed the remembered order once it does.
    setLast((prev) => (prev.size > 0 ? prev : readOrder(userId)));

    let cancelled = false;

    (async () => {
      const rooms = dmPeerRooms(await fetchDmMembers(), userId);
      const hidden = readHidden(userId);
      // Each chat shows as soon as it is known: one slow one must not hold back the rest.
      const show = (peer: string, message: LastMessage) => {
        if (!cancelled) setLast((prev) => new Map(prev).set(peer, message));
      };

      const entries = await Promise.all(
        accepted.flatMap((friend) => {
          const room = rooms.get(friend.profile.id);
          if (!room) return [];

          return [
            fetchLastMessage(room).then(async (message) => {
              if (!message) return null;

              const peer = friend.profile.id;
              const mine = message.profile_id === userId;
              const createdAt = message.created_at;
              setLast((prev) =>
                cancelled || prev.get(peer)?.createdAt === createdAt
                  ? prev
                  : new Map(prev).set(peer, {
                      createdAt,
                      mine,
                      text: null,
                      cached: true,
                    })
              );
              // The server holds only a placeholder; Rust has the text, syncing if it must.
              const text = !hasEncryptedChats
                ? null
                : message.sender_device
                  ? await chatToken()
                      .then((token) =>
                        window.electron.chatPreview(token, room, message.id)
                      )
                      .then((preview) => preview?.text ?? null)
                      .catch(() => null)
                  : keyring
                    ? await decryptDm(
                        keyring,
                        message.content,
                        mine,
                        parseKey(friend.profile.public_key)
                      )
                    : null;
              const shown = {
                createdAt,
                mine,
                text,
                // Hidden here: it still sorts the list but its text stays out of it.
                cached: hidden.includes(message.id),
              };
              show(peer, shown);
              return [peer, shown] as const;
            }),
          ];
        })
      );

      if (!cancelled) {
        const fresh = new Map(
          entries.flatMap((entry) => (entry ? [entry] : []))
        );
        setLast(fresh);
        writeOrder(userId, fresh);
      }
    })().catch((err) => logger.error("Failed to load last messages", err));

    return () => {
      cancelled = true;
    };
    // `accepted` is derived from `signature`; listing it would refetch on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, signature, keyring, refreshKey]);

  return last;
}
