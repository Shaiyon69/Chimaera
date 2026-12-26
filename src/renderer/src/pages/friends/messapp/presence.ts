import { useEffect, useRef, useState } from "react";

import { useAppSelector } from "@renderer/hooks";
import { useSessionStart, type PresenceLines } from "@renderer/rich-presence";
import { cachedImage } from "@shared";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { messapp } from "./client";
import { useMyStatus } from "./my-status";
import {
  accentHex,
  OFFLINE,
  toFriendPresence,
  toPayload,
  type FriendPresence,
  type PlayingNow,
  type PresencePayload,
} from "./presence-core";

const SHARE_KEY = "messapp:share-playing";
const SHARE_EVENT = "messapp:share-playing-changed";
const TRACK_RETRY_MS = 5_000;
// New on each run, so it does not follow the user around.
const DEVICE = crypto.randomUUID();

// shortcut: channels are public, so any signed-in user can join one by name; fine for
// "playing" data, move to private channels with RLS on realtime.messages if that changes.
const channelName = (userId: string) => `chimaera-presence-${userId}`;

type SharedChannel = {
  channel: RealtimeChannel;
  refs: number;
  subscribed: boolean;
  onSync: Set<() => void>;
  onSubscribed: Set<() => void>;
};

// One channel per topic, shared by every hook that needs it. messapp.channel() returns the
// existing channel for a topic, and removeChannel() is async, so a second hook (Home and the
// Friends page, your own broadcast, a StrictMode remount) would add presence callbacks to a
// channel that is already subscribed, which throws.
const shared = new Map<string, SharedChannel>();

const joinPresence = (userId: string) => {
  let entry = shared.get(userId);
  if (!entry) {
    const created: SharedChannel = {
      channel: messapp.channel(channelName(userId)),
      refs: 0,
      subscribed: false,
      onSync: new Set(),
      onSubscribed: new Set(),
    };
    created.channel
      .on("presence", { event: "sync" }, () =>
        created.onSync.forEach((listener) => listener())
      )
      .subscribe((status) => {
        created.subscribed = status === "SUBSCRIBED";
        if (created.subscribed) {
          created.onSubscribed.forEach((listener) => listener());
        }
      });
    shared.set(userId, created);
    entry = created;
  }
  entry.refs += 1;
  return entry;
};

const leavePresence = (userId: string, entry: SharedChannel) => {
  entry.refs -= 1;
  if (entry.refs > 0) return;
  shared.delete(userId);
  void messapp.removeChannel(entry.channel);
};

export const getSharePlaying = () => {
  try {
    return localStorage.getItem(SHARE_KEY) !== "false";
  } catch {
    return true;
  }
};

export const setSharePlaying = (share: boolean) => {
  try {
    localStorage.setItem(SHARE_KEY, String(share));
  } catch {
    // Storage blocked: the toggle just won't persist.
  }
  window.dispatchEvent(new Event(SHARE_EVENT));
};

const accents = new Map<string, Promise<string | null>>();

const readAccent = (url: string) =>
  new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 24;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx?.drawImage(img, 0, 0, 24, 24);
        resolve(ctx ? accentHex(ctx.getImageData(0, 0, 24, 24).data) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });

/** The cover's colour for friends' "Playing X" label; null for local or unreadable images. */
function useCoverAccent(url: string | null) {
  const [accent, setAccent] = useState<string | null>(null);
  useEffect(() => {
    setAccent(null);
    if (!url || !/^https:\/\//i.test(url)) return;
    let live = true;
    if (!accents.has(url)) accents.set(url, readAccent(cachedImage(url)));
    void accents.get(url)?.then((color) => {
      if (live) setAccent(color);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return accent;
}

/** Tracks this user's online state and current game; mount once, app-wide. */
export function usePresenceBroadcast(
  userId: string | null,
  lines: PresenceLines | null
) {
  const gameRunning = useAppSelector((state) => state.gameRunning.gameRunning);
  const [share, setShare] = useState(getSharePlaying);

  useEffect(() => {
    const sync = () => setShare(getSharePlaying());
    window.addEventListener(SHARE_EVENT, sync);
    return () => window.removeEventListener(SHARE_EVENT, sync);
  }, []);

  const status = useMyStatus();
  const startedAt = useSessionStart(gameRunning);

  // Read through the image cache, which allows canvas reads; local files stay without one.
  const coverUrl = gameRunning?.coverImageUrl || gameRunning?.iconUrl || null;
  const accent = useCoverAccent(coverUrl);

  // A game hidden from others stays hidden here too, as it does in the shared library.
  const playing: PlayingNow | null =
    gameRunning && !gameRunning.isHiddenFromOthers
      ? {
          title: gameRunning.title,
          objectId: gameRunning.objectId,
          shop: gameRunning.shop,
          iconUrl: gameRunning.iconUrl,
          startedAt,
          accent,
          // The Rich Presence lines, so friends see the same status as on Discord.
          details: lines?.details ?? null,
          state: lines?.state ?? null,
        }
      : null;
  // A stable primitive, so the effect re-tracks only when the game actually changes.
  const playingKey = playing ? JSON.stringify(playing) : "";

  // Set while the channel is joined.
  const trackRef = useRef<(() => void) | null>(null);
  const payloadRef = useRef<PresencePayload | null>(null);

  // Declared first, so the join below already has something to send. A change is sent on the
  // open channel: leaving to rejoin would show friends "offline" for a moment.
  useEffect(() => {
    payloadRef.current = {
      ...toPayload(
        playingKey ? (JSON.parse(playingKey) as PlayingNow) : null,
        share,
        status
      ),
      device: DEVICE,
    };
    trackRef.current?.();
  }, [playingKey, share, status]);

  useEffect(() => {
    if (!userId) return;

    const entry = joinPresence(userId);
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const track = async () => {
      clearTimeout(retry);
      const payload = payloadRef.current;
      // Joining again tracks by itself.
      if (!entry.subscribed || !payload) return;
      const result = await entry.channel.track(payload);
      // A newer payload has its own try.
      if (result === "ok" || !live || payload !== payloadRef.current) return;
      clearTimeout(retry);
      retry = setTimeout(track, TRACK_RETRY_MS);
    };
    trackRef.current = track;
    entry.onSubscribed.add(track);
    void track();

    return () => {
      live = false;
      clearTimeout(retry);
      trackRef.current = null;
      entry.onSubscribed.delete(track);
      leavePresence(userId, entry);
    };
  }, [userId]);
}

/** Live presence of the given friends, keyed by their user id. */
export function usePresence(friendIds: string[]) {
  const [presence, setPresence] = useState<Map<string, FriendPresence>>(
    new Map()
  );
  // Sorted, so a list in a new order does not leave and rejoin every channel.
  const idsKey = friendIds.toSorted().join(",");

  useEffect(() => {
    if (!idsKey) return;

    const joined = idsKey.split(",").map((id) => {
      const entry = joinPresence(id);
      const sync = () => {
        const entries = Object.values(entry.channel.presenceState()).flat();
        setPresence((prev) =>
          new Map(prev).set(
            id,
            toFriendPresence(entries as Partial<PresencePayload>[])
          )
        );
      };
      entry.onSync.add(sync);
      // A channel another hook already joined won't sync again until something changes.
      if (entry.subscribed) sync();
      return { id, entry, sync };
    });

    return () => {
      joined.forEach(({ id, entry, sync }) => {
        entry.onSync.delete(sync);
        leavePresence(id, entry);
      });
      setPresence(new Map());
    };
  }, [idsKey]);

  return (id: string) => presence.get(id) ?? OFFLINE;
}

/** The current time, refreshed every minute so playtimes tick. */
export function useMinuteClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}
