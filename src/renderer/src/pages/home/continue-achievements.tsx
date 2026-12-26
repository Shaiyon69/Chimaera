import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trophy } from "lucide-react";
import type { LibraryGame } from "@types";
import { isGameCompleted } from "@renderer/helpers";
import { latestUnlock, remoteKey } from "../friends/messapp/device-remote-core";
import { usePcRemote } from "../library/use-pc-action";
import { useAchievements } from "./use-achievements";

/** How far the game's achievements are and the newest one, or the award once all are unlocked. */
export function ContinueAchievements({
  game,
}: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("home");
  const remote = usePcRemote();
  const achievements = useAchievements(game.shop, game.objectId);
  const [failedIcon, setFailedIcon] = useState<string | null>(null);

  const total = achievements.length || (game.achievementCount ?? 0);
  const unlocked = achievements.length
    ? achievements.filter((achievement) => achievement.unlocked).length
    : (game.unlockedAchievementCount ?? 0);
  // Below the unlocks, the total is stale.
  if (total === 0 || total < unlocked) return null;

  if (isGameCompleted(total, unlocked)) {
    return (
      <div className="home__trophies home__trophies--platinum">
        <span className="home__trophies-award">
          <Trophy size={28} aria-hidden="true" />
        </span>
        <div className="home__trophies-text">
          <strong>{t("platinum")}</strong>
          <span>{t("all_achievements", { count: total })}</span>
        </div>
      </div>
    );
  }

  const key = remoteKey(game.shop, game.objectId);
  const latest = remote
    ? remote.latest?.key === key
      ? remote.latest
      : null
    : latestUnlock(key, achievements);

  return (
    <div className="home__trophies">
      <div className="home__trophies-count">
        <Trophy size={18} aria-hidden="true" />
        <strong>
          {unlocked} / {total}
        </strong>
        <span>{Math.floor((unlocked / total) * 100)}%</span>
      </div>
      <progress
        className="home__trophies-bar"
        value={unlocked}
        max={total}
        aria-label={t("achievement_progress")}
      />
      {latest && (
        <div className="home__trophies-latest">
          {latest.icon && latest.icon !== failedIcon && (
            <img
              src={latest.icon}
              alt=""
              onError={() => setFailedIcon(latest.icon)}
            />
          )}
          <div className="home__trophies-text">
            <span>{t("latest_achievement")}</span>
            <strong>{latest.name}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
