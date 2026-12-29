import { plainEmojis } from "./emoji-core.js";
import { dayDiff } from "./message-groups.js";

/** Messapp's gesture sizes, so the same movement works in both apps. */
export const HOLD_MS = 420;
export const HOLD_SLOP_PX = 10;
export const SWIPE_REPLY_PX = 64;
const SWIPE_MAX_PX = 88;

/**
 * How far a message follows the finger, or 0 when the movement is not a swipe toward the
 * middle of the chat (right for received, left for own).
 */
export const swipeOffset = (dx: number, mine: boolean) => {
  const inward = mine ? -dx : dx;
  if (inward <= 0) return 0;
  return Math.min(inward, SWIPE_MAX_PX) * (mine ? -1 : 1);
};

/** Sideways enough to be a swipe instead of a scroll. */
export const isSwipe = (dx: number, dy: number) =>
  Math.abs(dx) > HOLD_SLOP_PX && Math.abs(dx) > Math.abs(dy) * 1.2;

const EMOJI_ONLY =
  /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\s)+$/u;

/** One to three emoji and nothing else are drawn large, without a bubble. */
export const isJumboEmoji = (written: string | null) => {
  const text = written && plainEmojis(written);
  if (!text || text.length > 40 || !EMOJI_ONLY.test(text)) return false;
  const count = [...new Intl.Segmenter().segment(text.replace(/\s/g, ""))]
    .length;
  return count > 0 && count <= 3;
};

/** A chat row's time: the clock today, the weekday this week, else the date. */
export const chatTime = (iso: string, now: Date = new Date()) => {
  const date = new Date(iso);
  const days = dayDiff(iso, now);
  if (days <= 0) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  if (days < 7) return date.toLocaleDateString([], { weekday: "short" });
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
};

/** Pinned chats lead; each half keeps the order it came in. */
export const pinnedFirst = <T>(
  rows: T[],
  pinned: string[],
  idOf: (row: T) => string
) => [
  ...rows.filter((row) => pinned.includes(idOf(row))),
  ...rows.filter((row) => !pinned.includes(idOf(row))),
];

interface SeenCandidate {
  id: string;
  mine: boolean;
  createdAt: string;
  status?: string;
  system?: unknown;
}

/** Read times only move forward, whichever of a load and a live update lands last. */
export const mergeReads = (
  current: Record<string, string>,
  incoming: Record<string, string>
) => {
  const merged = { ...current };
  for (const [id, at] of Object.entries(incoming)) {
    if (!merged[id] || Date.parse(at) > Date.parse(merged[id])) merged[id] = at;
  }
  return merged;
};

/** My newest message somebody else has read, and who read it. `reads` is profile id to last_read_at. */
export const seenMessage = (
  lines: SeenCandidate[],
  reads: Record<string, string>
): { id: string; by: string[] } | null => {
  // Parsed, not compared as text: the server writes "+00:00" where lines have "Z".
  const readers = Object.entries(reads).map(
    ([id, at]) => [id, Date.parse(at)] as const
  );
  for (const line of lines.toReversed()) {
    if (!line.mine || line.status || line.system) continue;
    const sentAt = Date.parse(line.createdAt);
    const by = readers.filter(([, at]) => at >= sentAt).map(([id]) => id);
    if (by.length) return { id: line.id, by };
  }
  return null;
};

export interface ScrollSpot {
  top: number;
  height: number;
}

/** Whether a scroll came from someone moving up. When the messages change height the browser
 * moves the view itself, which also reads as up. */
export const scrolledUp = (before: ScrollSpot, now: ScrollSpot) =>
  now.top < before.top && now.height === before.height;
