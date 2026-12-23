import { useCallback, useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchMessageTimes, fetchReads, writeRead } from "./api";
import { mergeReads } from "./chat-feel-core";

const OFF_KEY = "messapp-read-receipts-off";

export const sendsReadReceipts = () => {
  try {
    return localStorage.getItem(OFF_KEY) !== "1";
  } catch {
    return true;
  }
};

export const setSendsReadReceipts = (on: boolean) => {
  if (on) localStorage.removeItem(OFF_KEY);
  else localStorage.setItem(OFF_KEY, "1");
};

/** When everyone else last read this room; `onRead` takes the live updates. */
export function useReads(userId: string, roomId: string | null) {
  const [reads, setReads] = useState<Record<string, string>>({});

  const onRead = useCallback(
    (profileId: string, at: string) => {
      if (profileId === userId) return;
      setReads((current) => mergeReads(current, { [profileId]: at }));
    },
    [userId]
  );

  useEffect(() => {
    if (!roomId) return;
    let cancelled = false;
    const load = () =>
      fetchReads(roomId)
        .then((rows) => {
          if (cancelled) return;
          const loaded = Object.fromEntries(
            rows
              .filter((row) => row.profile_id !== userId)
              .map((row) => [row.profile_id, row.last_read_at])
          );
          setReads((current) => mergeReads(current, loaded));
        })
        .catch((err) => logger.error("Failed to load read receipts", err));
    void load();
    // Live updates are lost while the app sleeps or is offline.
    window.addEventListener("focus", load);
    window.addEventListener("online", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
    };
  }, [roomId, userId]);

  return { reads, onRead };
}

/** Server time of the newest messages, by id. Loads again when `newestId` changes. */
export function useMessageTimes(
  roomId: string | null,
  newestId: string | undefined
) {
  const [times, setTimes] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!roomId || !newestId) return;
    let cancelled = false;
    const load = () =>
      fetchMessageTimes(roomId)
        .then((rows) => {
          if (cancelled) return;
          setTimes(
            Object.fromEntries(rows.map((row) => [row.id, row.created_at]))
          );
        })
        .catch((err) => logger.error("Failed to load message times", err));
    void load();
    window.addEventListener("online", load);
    return () => {
      cancelled = true;
      window.removeEventListener("online", load);
    };
  }, [roomId, newestId]);
  return times;
}

/**
 * Reports my own reading while the window has focus. `newestAt` is the server time of the
 * newest message from someone else, so a wrong clock here can't mark later messages as seen.
 */
export function useReportRead(
  userId: string,
  roomId: string | null,
  newestAt: string | undefined
) {
  const reportedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!roomId || !newestAt) return;
    const report = () => {
      const before = reportedRef.current;
      // Hiding the newest message must not move the mark back.
      if (before && Date.parse(before) >= Date.parse(newestAt)) return;
      if (!document.hasFocus() || !sendsReadReceipts()) return;
      reportedRef.current = newestAt;
      writeRead(userId, roomId, newestAt).catch((err) => {
        // The next focus or message tries again.
        reportedRef.current = before;
        logger.error("Failed to send read receipt", err);
      });
    };
    report();
    window.addEventListener("focus", report);
    return () => window.removeEventListener("focus", report);
  }, [userId, roomId, newestAt]);
}
