import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import { fetchGroups, fetchProfiles, isBlocked } from "./api";
import {
  dmCallTopic,
  parseRing,
  stillRings,
  type CallPeer,
  type CallRing,
} from "./call-core";
import { openTopic, type OpenTopic } from "./call-realtime";
import { getCall, notify, RING_MS, type CallPlace } from "./call-session";
import { messapp } from "./client";
import { groupTitle } from "./groups-core";
import { readMuted } from "./muted-chats";
import { getMyStatus, onMyStatus } from "./my-status";
import { shownName } from "./profile-merge";
import { showChatToast } from "./push";
import { onPushedRing } from "./pushed-ring";

/** The caller writes a missed call down when they stop; this gives them the time. */
const MISSED_AFTER_MS = 3000;
/** A ring can be here before the server says its caller is in the call. Longer than between rings. */
const EARLY_MS = 5000;

export interface IncomingCall {
  ring: CallRing;
  place: CallPlace;
  /** Who calls; in a group that is not its title. */
  caller: string;
  /** "Answer" was already pressed, on the phone's notification. */
  answered: boolean;
}

/** The place a ring speaks of, or null when I am not in it with the caller. */
const placeOf = async (
  { roomId, from }: CallRing,
  userId: string,
  unnamed: string
) => {
  // All at once: on a slow network each wait is time the call does not ring.
  const [{ data: members, error }, groups, [profile]] = await Promise.all([
    messapp
      .from("dm_members")
      .select("profile_id")
      .eq("dm_room_id", roomId)
      .overrideTypes<{ profile_id: string }[], { merge: false }>(),
    fetchGroups(userId),
    fetchProfiles([from]),
  ]);
  if (error) throw error;
  const ids = members.map((member) => member.profile_id);
  if (!ids.includes(from) || !ids.includes(userId) || !profile) return null;
  const group = groups?.find(({ id }) => id === roomId);
  const title = group ? groupTitle(group, userId, unnamed) : shownName(profile);
  const place: CallPlace = {
    kind: group ? "group" : "dm",
    id: roomId,
    topic: dmCallTopic(roomId),
    title,
    profile,
    ring: ids.filter((id) => id !== userId),
  };
  return { place, caller: shownName(profile), chat: group?.id ?? from };
};

/** Says once which calls were missed, also the ones from while the app was closed. */
const announceMissed = async (userId: string, text: string) => {
  // Left unread, so they are said once I can be disturbed again.
  if (getMyStatus() === "dnd") return;
  const unread = await messapp
    .from("notifications")
    .select("id, actor_id")
    .eq("recipient_id", userId)
    .eq("kind", "missed_call")
    .is("read_at", null)
    .overrideTypes<
      { id: string; actor_id: string | null }[],
      { merge: false }
    >();
  if (unread.error) throw unread.error;
  if (!unread.data.length) return;
  const profiles = await fetchProfiles([
    ...new Set(unread.data.flatMap(({ actor_id }) => actor_id ?? [])),
  ]);
  // Marked only when all is ready to show, and before it shows, so one device says it.
  const { data, error } = await messapp
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .in(
      "id",
      unread.data.map(({ id }) => id)
    )
    .is("read_at", null)
    .select("actor_id, dm_room_id")
    .overrideTypes<
      { actor_id: string | null; dm_room_id: string | null }[],
      { merge: false }
    >();
  if (error) throw error;
  // One per caller and chat: the same person may have called in two.
  const missed = new Map(
    data.map((row) => [`${row.actor_id} ${row.dm_room_id}`, row] as const)
  );
  const muted = readMuted(userId);
  for (const { actor_id, dm_room_id: room } of missed.values()) {
    const profile = profiles.find(({ id }) => id === actor_id);
    if (!profile || !room || isBlocked(profile.id)) continue;
    // A muted group is kept under its room, a muted person under their profile.
    if (muted.includes(profile.id) || muted.includes(room)) continue;
    await showChatToast({
      room,
      senderId: profile.id,
      name: shownName(profile),
      picture: profile.avatar_url ?? undefined,
      action: text,
      groupLine: text,
    }).catch((err) => logger.warn("Failed to announce a missed call", err));
  }
};

/** Calls that ring me, app-wide. One at a time. */
export const useIncomingCall = (userId: string | null) => {
  const { t } = useTranslation("messapp");
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const openRef = useRef<{ topic: OpenTopic; stop: () => void } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let gone = false;
    let missedTimer: ReturnType<typeof setTimeout>;
    /** Rings already shown or turned down; a caller rings every few seconds. */
    const seen = new Set<string>();
    /** The ones of them that no longer ring here. */
    const over = new Set<string>();
    /** The ring whose notification was tapped: the person waits to hear what became of it. */
    let tapped: string | null = null;
    /** The ring whose notification had "Answer" pressed. */
    let answered: string | null = null;

    const checkMissed = () => {
      // The website hears of them by push, and saying them marks them read everywhere.
      if (isWebsite) return;
      announceMissed(userId, tRef.current("missed_call")).catch((err) =>
        logger.warn("Failed to read missed calls", err)
      );
    };

    const onRing = async (ring: CallRing) => {
      if (
        openRef.current ||
        seen.has(ring.id) ||
        ring.from === userId ||
        isBlocked(ring.from) ||
        getMyStatus() === "dnd" ||
        getCall()?.place.id === ring.roomId
      ) {
        return;
      }
      seen.add(ring.id);
      // Joined meanwhile, so who is there is known sooner. It stays open for a moment once closed.
      const ahead = openTopic(dmCallTopic(ring.roomId), { onPeers: () => {} });
      const found = await placeOf(ring, userId, tRef.current("group")).finally(
        ahead.close
      );
      if (gone || !found) return;
      if (openRef.current) {
        // An earlier ring has the line; this one may try again.
        seen.delete(ring.id);
        return;
      }
      if (readMuted(userId).includes(found.chat)) return;

      let shown = false;
      let early: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        clearTimeout(timer);
        clearTimeout(early);
        topic.close();
        openRef.current = null;
        over.add(ring.id);
        setIncoming(null);
      };
      const stopUnanswered = () => {
        stop();
        clearTimeout(missedTimer);
        missedTimer = setTimeout(checkMissed, MISSED_AFTER_MS);
      };
      const timer = setTimeout(stopUnanswered, RING_MS);
      const onPeers = (peers: CallPeer[]) => {
        // It can answer at once, before `topic` is set.
        queueMicrotask(() => {
          if (openRef.current?.topic !== topic) return;
          if (stillRings(peers, ring, userId)) {
            if (shown) return;
            shown = true;
            clearTimeout(early);
            setIncoming({
              ring,
              place: found.place,
              caller: found.caller,
              answered: answered === ring.id,
            });
            if (isWebsite) return;
            if (document.hasFocus()) return;
            const text = tRef.current(
              ring.video ? "calls_you_video" : "calls_you"
            );
            showChatToast({
              room: ring.roomId,
              senderId: ring.from,
              name: found.caller,
              picture: found.place.profile.avatar_url ?? undefined,
              group:
                found.place.kind === "group" ? found.place.title : undefined,
              action: text,
              groupLine: tRef.current("sent_in_group", {
                name: found.caller,
                action: text,
              }),
              isCall: true,
            }).catch((err) => logger.warn("Failed to announce a call", err));
          } else if (shown) stopUnanswered();
          else {
            // Hung up before I could look, which must not hold up the next call. If I am only
            // too early, they ring again.
            early ??= setTimeout(() => {
              seen.delete(ring.id);
              stop();
              if (tapped === ring.id) notify("call_ended");
            }, EARLY_MS);
          }
        });
      };
      const topic = openTopic(found.place.topic, { onPeers });
      openRef.current = { topic, stop };
    };

    const takeRing = (ring: CallRing) =>
      void onRing(ring).catch((err) => {
        logger.warn("Failed to take a call", err);
        // The caller rings again.
        seen.delete(ring.id);
      });

    const stopPushed = onPushedRing(({ ring, answer }) => {
      if (answer) {
        answered = ring.id;
        // It may ring here already, from before the button was pressed.
        setIncoming((shown) =>
          shown?.ring.id === ring.id ? { ...shown, answered: true } : shown
        );
      }
      tapped = ring.id;
      const ended =
        seen.has(ring.id) &&
        over.has(ring.id) &&
        !openRef.current &&
        getCall()?.place.id !== ring.roomId;
      if (ended) notify("call_ended");
      else takeRing(ring);
    });

    const channel = messapp
      .channel(`call:${userId}`, { config: { private: true } })
      .on("broadcast", { event: "ring" }, ({ payload }) => {
        const ring = parseRing(payload);
        if (ring) takeRing(ring);
      })
      .subscribe((status, err) => {
        if (status === "SUBSCRIBED") checkMissed();
        else if (status !== "CLOSED")
          logger.warn("Calls cannot ring here", status, err);
      });

    // It waited while I was on do not disturb.
    const stopStatus = onMyStatus(checkMissed);

    return () => {
      gone = true;
      stopStatus();
      stopPushed();
      clearTimeout(missedTimer);
      openRef.current?.stop();
      void messapp.removeChannel(channel);
    };
  }, [userId]);

  /** Stops the ringing; `declined` also tells the caller. */
  const close = useCallback(
    (declined: boolean) => {
      const open = openRef.current;
      if (declined) open?.topic.send({ type: "decline", from: userId });
      open?.stop();
    },
    [userId]
  );

  return { incoming, close };
};

/** Who is in a call I may join; null until known. */
export const useCallPeers = (topic: string | null) => {
  const [found, setFound] = useState<{
    topic: string;
    peers: CallPeer[];
  } | null>(null);
  useEffect(() => {
    if (!topic) return;
    const open = openTopic(topic, {
      onPeers: (peers) => setFound({ topic, peers }),
    });
    return open.close;
  }, [topic]);
  return found && found.topic === topic ? found.peers : null;
};
