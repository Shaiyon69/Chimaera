import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { maxBy } from "lodash-es";

import { canPlayGame } from "@renderer/components/game-context-menu/use-game-actions";
import { useAppSelector } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { useAchievements } from "../../home/use-achievements";
import { messapp } from "./client";
import {
  latestUnlock,
  parseCommand,
  parseError,
  parsePcs,
  remoteKey,
  type PcState,
  type RemoteCommand,
  type RemoteError,
} from "./device-remote-core";

/** New each start: it only has to tell apart the PCs that are online together. */
const PC_ID = crypto.randomUUID();
const ANSWER_TIMEOUT_MS = 15_000;

// messapp.channel() hands back a channel that is still closing, which then refuses new
// presence callbacks, so each join waits for the last one to be gone.
let closing: Promise<unknown> = Promise.resolve();

/** Joins the user's private device topic; returns its cleanup. */
const joinDeviceTopic = (
  userId: string,
  setUp: (channel: RealtimeChannel) => void,
  onStatus: (channel: RealtimeChannel, subscribed: boolean) => void
) => {
  let live = true;
  let channel: RealtimeChannel | null = null;

  void closing.then(() => {
    if (!live) return;
    const joined = messapp.channel(`device:${userId}`, {
      config: { private: true, presence: { enabled: true } },
    });
    channel = joined;
    setUp(joined);
    joined.subscribe((status, error) => {
      if (error) logger.error("Device channel failed", error);
      if (live) onStatus(joined, status === "SUBSCRIBED");
    });
  });

  return () => {
    live = false;
    if (channel) {
      closing = messapp.removeChannel(channel).catch(() => undefined);
    }
  };
};

/** PC side: shares the installed games and runs the phone's commands. Mount once, app-wide. */
export function useRemoteHost(userId: string | null) {
  const allowed = useAppSelector(
    (state) => state.userPreferences.value?.allowRemoteControl === true
  );
  const games = useAppSelector((state) => state.library.value);
  const gameRunning = useAppSelector((state) => state.gameRunning.gameRunning);
  const [channel, setChannel] = useState<RealtimeChannel | null>(null);
  const hostId = allowed ? userId : null;

  // The game on the phone's home page.
  const lastPlayed = useMemo(
    () =>
      maxBy(
        games.filter((game) => game.lastTimePlayed && !game.isConcealed),
        (game) => new Date(game.lastTimePlayed!).getTime()
      ),
    [games]
  );
  const shared = hostId ? lastPlayed : undefined;
  const achievements = useAchievements(shared?.shop, shared?.objectId);

  // A string, so the state is sent again only when it really changed.
  const state = useMemo(
    () =>
      JSON.stringify({
        pcId: PC_ID,
        installed: games
          .filter(canPlayGame)
          .map((game) => remoteKey(game.shop, game.objectId)),
        running:
          gameRunning && remoteKey(gameRunning.shop, gameRunning.objectId),
        latest:
          shared &&
          latestUnlock(remoteKey(shared.shop, shared.objectId), achievements),
      } satisfies PcState),
    [games, gameRunning, shared, achievements]
  );

  useEffect(() => {
    if (!hostId) return;

    const run = async (joined: RealtimeChannel, command: RemoteCommand) => {
      let error: string | null;
      try {
        error = await window.electron.runRemoteCommand(
          command.action,
          command.shop,
          command.objectId
        );
      } catch (err) {
        logger.error("Remote command failed", err);
        error = "failed";
      }
      await joined.send({
        type: "broadcast",
        event: "result",
        payload: { id: command.id, error },
      });
    };

    const leave = joinDeviceTopic(
      hostId,
      (joined) =>
        joined.on("broadcast", { event: "command" }, ({ payload }) => {
          const command = parseCommand(payload, PC_ID);
          if (command) void run(joined, command);
        }),
      (joined, subscribed) => setChannel(subscribed ? joined : null)
    );
    return () => {
      leave();
      setChannel(null);
    };
  }, [hostId]);

  useEffect(() => {
    if (channel) void channel.track(JSON.parse(state));
  }, [channel, state]);
}

/** Phone side: the PCs that accept commands now, and a way to send them one. */
export function useRemotePcs(userId: string | null) {
  const [pcs, setPcs] = useState<PcState[]>([]);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const waiting = useRef(
    new Map<string, (error: RemoteError | null) => void>()
  );

  useEffect(() => {
    if (!userId) return;
    const leave = joinDeviceTopic(
      userId,
      (joined) =>
        joined
          .on("presence", { event: "sync" }, () =>
            setPcs(parsePcs(Object.values(joined.presenceState()).flat()))
          )
          .on("broadcast", { event: "result" }, ({ payload }) =>
            waiting.current.get(payload?.id)?.(parseError(payload.error))
          ),
      (joined, subscribed) => {
        channelRef.current = subscribed ? joined : null;
        if (!subscribed) setPcs([]);
      }
    );
    return () => {
      leave();
      channelRef.current = null;
      setPcs([]);
    };
  }, [userId]);

  /** Null once the PC has started it; "no_answer" when the PC stays silent. */
  const send = useCallback(
    async (
      command: Omit<RemoteCommand, "id">
    ): Promise<RemoteError | "no_answer" | null> => {
      const channel = channelRef.current;
      if (!channel) return "no_answer";
      const id = crypto.randomUUID();
      try {
        return await new Promise((resolve) => {
          waiting.current.set(id, resolve);
          setTimeout(() => resolve("no_answer"), ANSWER_TIMEOUT_MS);
          void channel.send({
            type: "broadcast",
            event: "command",
            payload: { ...command, id },
          });
        });
      } finally {
        waiting.current.delete(id);
      }
    },
    []
  );

  return { pcs, send };
}
