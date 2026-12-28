import i18next from "i18next";

import { logger } from "@renderer/logger";

import { callTime } from "./call-core";
import { readDisappear } from "./disappearing-core";
import { chatToken } from "./e2ee-chat";
import type { CallRecord } from "./e2ee-lines";
import { announceRooms } from "./synced-rooms";

interface EndedCall {
  roomId: string;
  userId: string;
  friendId: string;
  video: boolean;
  /** When it began to ring. */
  at: number;
  /** Null when nobody answered. */
  seconds: number | null;
}

/** What the chat says of a call. */
export const callText = (
  { video, seconds }: Pick<CallRecord, "video" | "seconds">,
  mine: boolean
) => {
  const kind = video ? "video" : "voice";
  if (seconds !== undefined) {
    return i18next.t(`messapp:call_log_${kind}`, { time: callTime(seconds) });
  }
  return i18next.t(
    mine ? "messapp:call_log_unanswered" : `messapp:call_log_missed_${kind}`
  );
};

/**
 * Writes a call into the chat, for both sides.
 * shortcut: only the caller's app knows and tries once, so a call that ends because it closed or
 * went offline leaves no line; keep them for a later try if that is missed.
 */
export const logCall = async (call: EndedCall) => {
  const { roomId, video, at, seconds } = call;
  // Apps without call lines show this.
  const text = callText({ video, seconds: seconds ?? undefined }, false);
  const disappear = readDisappear(`${call.userId}:${call.friendId}`);
  try {
    await window.electron.chatSend(await chatToken(), roomId, {
      type: "message",
      text,
      call: { video, at, ...(seconds !== null && { seconds }) },
      ...(disappear && { expires_at: Date.now() + disappear }),
    });
    announceRooms([roomId]);
  } catch (err) {
    logger.warn("Failed to write a call into the chat", err);
  }
};
