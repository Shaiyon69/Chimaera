import type { GameShop } from "@types";

import type { Inset } from "../friends/messapp/call-view-core";

/** `steam:123` as the running games list gives it. */
export const parseGameId = (id: string) => {
  const colon = id.indexOf(":");
  return {
    shop: id.slice(0, colon) as GameShop,
    objectId: id.slice(colon + 1),
  };
};

export const PANELS = [
  "overview",
  "achievements",
  "notes",
  "screenshots",
  "browser",
  "voice",
  "screen",
  "chats",
] as const;
export type OverlayPanel = (typeof PANELS)[number];

/** These say something about the running game, so they need one. */
export const GAME_PANELS: OverlayPanel[] = [
  "overview",
  "achievements",
  "screenshots",
];

/** The panels left open last time, the front one last; `null` is the first time. */
export const readPanels = (stored: string | null): OverlayPanel[] => {
  const names = stored?.split(",") ?? ["overview", "achievements", "chats"];
  return names.flatMap((name) => PANELS.find((panel) => panel === name) ?? []);
};

export interface Size {
  width: number;
  height: number;
}

/** Where a window is on the overlay, in CSS pixels. */
export interface Place extends Size {
  x: number;
  y: number;
}

const EDGE = 20;
const COLUMN = 360;
const NEXT_COLUMN = COLUMN + 16;
/** Below the clock and the logo, and above the dock. */
const TOP = 164;
const DOCK = 100;

/** Beside the screen's sides first; what is opened now and then goes in the middle. */
export const defaultPlace = (panel: OverlayPanel, screen: Size): Place => {
  const room = screen.height - TOP - DOCK;
  const middle = (width: number, height: number, aside = 0) => ({
    x: Math.round((screen.width - width) / 2 + aside),
    y: TOP,
    width,
    height: Math.min(height, room),
  });
  const column = (x: number) => ({
    x,
    y: TOP,
    width: COLUMN,
    height: Math.min(600, room),
  });
  switch (panel) {
    case "overview":
      return column(EDGE);
    case "achievements":
      return column(EDGE + NEXT_COLUMN);
    case "chats":
      return column(screen.width - EDGE - COLUMN);
    case "voice":
      return column(screen.width - EDGE - COLUMN - NEXT_COLUMN);
    case "notes":
      return middle(440, 400, -348); // Beside the screenshots.
    case "screenshots":
      return middle(680, 520, 228);
    case "browser":
      return middle(Math.min(1120, screen.width - 2 * EDGE), room);
    case "screen":
      return middle(Math.min(960, screen.width - 2 * EDGE), 616); // 16:9 inside.
  }
};

/** All of it on the screen, which may be smaller than the one it was placed on. */
export const clampPlace = (place: Place, screen: Size): Place => {
  const width = Math.min(place.width, screen.width);
  const height = Math.min(place.height, screen.height);
  return {
    x: Math.max(0, Math.min(place.x, screen.width - width)),
    y: Math.max(0, Math.min(place.y, screen.height - height)),
    width,
    height,
  };
};

/** How far a box is from each side of the overlay, as the windows laid over it are placed. */
export const insetOf = (
  box: { left: number; top: number; right: number; bottom: number },
  screen: { innerWidth: number; innerHeight: number }
): Inset => ({
  left: Math.round(box.left),
  top: Math.round(box.top),
  right: Math.round(screen.innerWidth - box.right),
  bottom: Math.round(screen.innerHeight - box.bottom),
});

/** Touching sides do not count. */
export const overlaps = (a: Place, b: Place) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/** Where the user left each window; anything unreadable goes back to its first place. */
export const readPlaces = (
  stored: string | null
): Partial<Record<OverlayPanel, Place>> => {
  try {
    const places: Record<string, Place> = JSON.parse(stored ?? "{}") ?? {};
    return Object.fromEntries(
      Object.entries(places).filter(([, place]) =>
        [place?.x, place?.y, place?.width, place?.height].every(Number.isFinite)
      )
    );
  } catch {
    return {};
  }
};

/** An address as typed, or a search for anything that is not one. */
export const toAddress = (typed: string) => {
  const text = typed.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^[^\s/]+\.[^\s/.]{2,}(\/\S*)?$/.test(text)) return `https://${text}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`;
};

const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000;

/** Time played in the last two weeks, from the finished sessions. */
export const recentPlayTime = (
  sessions: { endedAt: number; durationMs: number }[],
  now: number
) =>
  sessions
    .filter(({ endedAt }) => endedAt > now - TWO_WEEKS_MS)
    .reduce((total, { durationMs }) => total + durationMs, 0);

export interface SendAttempt {
  id: string;
  text: string;
}

/**
 * Sending the same text again after an error keeps its id, so it can't arrive twice.
 * Changed text needs a new one: the server may already hold the first try.
 */
export const nextAttempt = (
  last: SendAttempt | null,
  text: string
): SendAttempt =>
  last?.text === text ? last : { id: crypto.randomUUID(), text };

interface PeerState {
  ready: boolean;
  blocked: boolean;
}

/** Who stops this chat from sending: nothing goes out until everyone in it can read it. */
export const findLock = <T extends PeerState>(states: T[]) => {
  const notReady = states.find((s) => !s.ready);
  if (notReady) return { reason: "not_ready" as const, state: notReady };
  const blocked = states.find((s) => s.blocked);
  return blocked ? { reason: "key_changed" as const, state: blocked } : null;
};
