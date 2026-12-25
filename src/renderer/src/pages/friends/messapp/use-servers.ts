import { useCallback, useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";

import { onServerEvent } from "./api";
import { getCall, leaveCall } from "./call-session";
import { onReturn } from "./on-return";
import { fetchServerList, writeChannelRead } from "./servers";
import { isAfter, withActivity } from "./servers-core";

const saveRead = (userId: string, channelId: string, at: string) =>
  writeChannelRead(userId, channelId, at).catch((err) =>
    logger.error("Failed to save the read mark", err)
  );

export type ServerList = Awaited<ReturnType<typeof fetchServerList>>;

/** The signed-in user's servers with their channels; `list` is null until loaded. */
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
      setFailed(false);
      // shortcut: heard only while the Friends page is open; watch app-wide if people get removed
      // mid-call elsewhere.
      const place = getCall()?.place;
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
    setList(null);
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
      void saveRead(userId, channelId, at);
    },
    [userId]
  );

  return { list, failed, refreshServers, markChannelRead };
}
