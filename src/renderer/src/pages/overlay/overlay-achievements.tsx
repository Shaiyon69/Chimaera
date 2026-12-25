import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, LockIcon } from "@primer/octicons-react";
import cn from "classnames";

import { AchievementProgress } from "@renderer/components";
import { useDate } from "@renderer/hooks";
import type { UserAchievement } from "@types";

/** The game's achievements: newest unlocks first, then the locked ones, as they come. */
export function OverlayAchievements({
  achievements,
}: Readonly<{ achievements: UserAchievement[] }>) {
  const { t } = useTranslation("overlay");
  const { t: ta } = useTranslation("achievement");
  const { formatDate } = useDate();
  const [revealed, setRevealed] = useState<string[]>([]);

  return (
    <>
      <AchievementProgress
        achievementCount={achievements.length}
        unlockedAchievementCount={achievements.filter((a) => a.unlocked).length}
        classNamePrefix="overlay"
        label={t("achievements")}
      />
      <ul className="overlay__list">
        {achievements.map((achievement) => (
          <li
            key={achievement.name}
            className={cn("overlay__trophy", {
              "overlay__trophy--locked": !achievement.unlocked,
            })}
          >
            <img
              src={achievement.icon}
              alt=""
              width={44}
              height={44}
              loading="lazy"
              decoding="async"
            />
            <span className="overlay__chat-text">
              <span className="overlay__name">{achievement.displayName}</span>
              {achievement.hiddenDescription &&
              !revealed.includes(achievement.name) ? (
                <button
                  type="button"
                  className="overlay__reveal"
                  onClick={() => setRevealed([...revealed, achievement.name])}
                >
                  {ta("reveal_description")}
                </button>
              ) : (
                <span className="overlay__trophy-about">
                  {achievement.hiddenDescription ?? achievement.description}
                </span>
              )}
              <span className="overlay__trophy-state">
                {achievement.unlocked ? (
                  <CheckIcon size={12} />
                ) : (
                  <LockIcon size={12} />
                )}
                {achievement.unlocked
                  ? achievement.unlockTime
                    ? ta("unlocked_on", {
                        date: formatDate(achievement.unlockTime),
                      })
                    : ta("filter_unlocked")
                  : ta("locked")}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
