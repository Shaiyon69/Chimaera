import { useCallback, useEffect, useRef, useState } from "react";

import { hasCalls } from "@renderer/device";
import { logger } from "@renderer/logger";

import { onServerEvent } from "./api";
import { getCall, leaveCall } from "./call-session";
import { readList, writeList } from "./list-cache";
import { onReturn } from "./on-return";
import { fetchServerList, writeChannelRead } from "./servers";
import { isAfter, withActivity } from "./servers-core";

const saveRead = (userId: string, channelId: string, at: string) =>
  writeChannelRead(userId, channelId, at).catch((err) =>
    logger.error("Failed to save the read mark", err)
  );

export type ServerList = Awaited<ReturnType<typeof fetchServerList>>;

// A Map is not JSON, so the read marks are kept as pairs.
type SavedServerList = Omit<ServerList, "reads"> & {
  reads: [string, string][];
};

const readServers = (userId: string): ServerList | null => {
  const saved = readList<SavedServerList>("servers", userId);
  return saved && { ...saved, reads: new Map(saved.reads) };
};

const writeServers = (userId: string, list: ServerList) =>
  writeList("servers", userId, { ...list, reads: [...list.reads] });

/** The signed-in user's servers with their channels, the last known ones first; `list` is null until loaded. */
export function useServers(userId: string | null) {
  const [list, setList] = useState<ServerList | null>(null);
  const [failed, setFailed] = useState(false);

  const userRef = useRef(userId);
  const requestRef = useRef(0);
  const readsRef = useRef(new Map<string, string>());
  /** Messages heard since the last request began; its answer may miss them. */
  const activityRef = useRef(new Map<string, string>());

  /** A failed refresh keeps the last list. */
  const refreshServers = useCallback(async () => {
    if (!userId) return null;
    const request = ++requestRef.current;
    activityRef.current = new Map();
    try {
      const next = await fetchServerList(userId);
      if (userRef.current !== userId) return null;
      // A later request has the newer answer.
      if (request !== requestRef.current) return next;
      next.channels = withActivity(next.channels, activityRef.current);
      // What was read while this was loading, or could not be saved.
      for (const { id } of next.channels) {
        const at = readsRef.current.get(id);
        const saved = next.reads.get(id);
        if (!at || (saved && !isAfter(at, saved))) continue;
        next.reads.set(id, at);
        void saveRead(userId, id, at);
      }
      setList(next);
      writeServers(userId, next);
      setFailed(false);
      // shortcut: heard only while the Friends page is open; watch app-wide if people get removed
      // mid-call elsewhere.
      const place = hasCalls ? getCall()?.place : undefined;
      if (
        place?.kind === "channel" &&
        !next.channels.some(({ id }) => id === place.id)
      ) {
        leaveCall();
      }
      return next;
    } catch (err) {
      logger.error("Failed to load servers", err);
      if (userRef.current === userId) setFailed(true);
      return null;
    }
  }, [userId]);

  useEffect(() => {
    userRef.current = userId;
    readsRef.current = new Map();
    setList(userId ? readServers(userId) : null);
    setFailed(false);
    if (!userId) return;

    void refreshServers();
    const stop = onServerEvent((message) => {
      if (!message) {
        void refreshServers();
        return;
      }
      const { channelId, createdAt } = message;
      if (!createdAt) return;
      activityRef.current.set(channelId, createdAt);
      setList(
        (current) =>
          current && {
            ...current,
            channels: withActivity(
              current.channels,
              new Map([[channelId, createdAt]])
            ),
          }
      );
    });
    // Catches a change the socket missed.
    const stopReturn = onReturn(() => void refreshServers());
    return () => {
      stop();
      stopReturn();
    };
  }, [userId, refreshServers]);

  const markChannelRead = useCallback(
    (channelId: string, at: string) => {
      const before = readsRef.current.get(channelId);
      if (!userId || (before && !isAfter(at, before))) return;
      readsRef.current.set(channelId, at);
      setList(
        (current) =>
          current && {
            ...current,
            reads: new Map(current.reads).set(channelId, at),
          }
      );
      const saved = readServers(userId);
      if (saved) {
        saved.reads.set(channelId, at);
        writeServers(userId, saved);
      }
      void saveRead(userId, channelId, at);
    },
    [userId]
  );

  return { list, failed, refreshServers, markChannelRead };
}
