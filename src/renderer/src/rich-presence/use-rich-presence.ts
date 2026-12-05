import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppSelector } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import {
  findBundledGame,
  getDisplayedPlayTimeInMilliseconds,
  getPlayTimeHoursAndMinutes,
} from "@shared";
import type { GameRunning } from "@types";

import {
  idleActivity,
  playingActivity,
  presenceLines,
  type PresenceLines,
} from "./rich-presence-core";

/** Epoch ms the running game started; fixed once per game, since the duration grows every tick. */
export function useSessionStart(gameRunning: GameRunning | null) {
  const started = useRef<{ id: string; at: number } | null>(null);
  if (!gameRunning) started.current = null;
  else if (started.current?.id !== gameRunning.id)
    started.current = {
      id: gameRunning.id,
      at: Date.now() - (gameRunning.sessionDurationInMillis || 0),
    };
  return started.current?.at ?? null;
}

/**
 * Sends the current game (or idle) to Discord and returns the rendered lines for Messapp.
 * Mount once, app-wide.
 */
export function useRichPresence(): PresenceLines | null {
  const { t } = useTranslation("settings");
  const gameRunning = useAppSelector((state) => state.gameRunning.gameRunning);
  const library = useAppSelector((state) => state.library.value);
  const preferences = useAppSelector((state) => state.userPreferences.value);
  const startedAt = useSessionStart(gameRunning);
  const [version, setVersion] = useState("");

  useEffect(() => {
    window.electron
      .getVersion()
      .then(setVersion)
      .catch(() => undefined);
  }, []);

  const game = gameRunning
    ? library.find((g) => g.id === gameRunning.id)
    : undefined;
  const unlocked = game?.unlockedAchievementCount ?? 0;
  const total = game?.achievementCount ?? 0;
  const { hours, minutes } = getPlayTimeHoursAndMinutes(
    game ? getDisplayedPlayTimeInMilliseconds(game) : 0
  );

  const lines: PresenceLines | null = gameRunning
    ? presenceLines(
        {
          details: preferences?.richPresenceDetails,
          state: preferences?.richPresenceState,
        },
        {
          game: gameRunning.title,
          achievements: total
            ? t("rich_presence_achievements", { unlocked, total })
            : "",
          unlocked: String(unlocked),
          total: String(total),
          playtime: t("rich_presence_playtime", {
            hours,
            minutes: String(minutes).padStart(2, "0"),
          }),
          version,
        }
      )
    : null;

  const enabled = !!preferences && preferences.discordRichPresence !== false;
  const appId = preferences?.discordAppId?.trim() ?? "";
  // Lantern Engine sets its own, richer presence for bundled games.
  const bundled = !!findBundledGame(gameRunning);

  const activity = !enabled
    ? null
    : gameRunning && lines
      ? bundled
        ? null
        : playingActivity({
            appId,
            lines,
            title: gameRunning.title,
            coverUrl: gameRunning.coverImageUrl,
            iconUrl: gameRunning.iconUrl,
            startedAt,
          })
      : preferences?.richPresenceIdle !== false
        ? idleActivity(appId, t("rich_presence_idle"))
        : null;
  // A stable primitive, so Discord only hears about real changes.
  const activityKey = activity ? JSON.stringify(activity) : "";
  const loaded = !!preferences;

  useEffect(() => {
    // Preferences not loaded yet: wait, so a user who turned it off never flashes on.
    if (!loaded) return;
    window.electron
      .updateRichPresence(activityKey ? JSON.parse(activityKey) : null)
      .catch((error) => logger.error("Rich presence update failed", error));
  }, [activityKey, loaded]);

  return lines;
}
