import { useDate, useEnterOnScroll } from "@renderer/hooks";
import type { UserAchievement } from "@types";
import { useTranslation } from "react-i18next";
import "./achievements.scss";
import {
  CheckIcon,
  EyeClosedIcon,
  LockIcon,
  SearchIcon,
} from "@primer/octicons-react";
import HydraIcon from "@renderer/assets/icons/hydra.svg?react";
import { SHOW_ACHIEVEMENT_POINTS } from "@shared";
import { useRef, useState } from "react";
import { FullscreenMediaModal } from "@renderer/components";

interface AchievementListProps {
  achievements: UserAchievement[];
}

export function AchievementList({
  achievements,
}: Readonly<AchievementListProps>) {
  const { t } = useTranslation("achievement");
  const { formatDate, formatDateTime } = useDate();

  const listRef = useRef<HTMLUListElement>(null);
  useEnterOnScroll(listRef, ".achievements__item");

  const [souvenir, setSouvenir] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const [revealed, setRevealed] = useState<string[]>([]);

  return (
    <ul ref={listRef} className="achievements__list">
      {achievements.map((achievement) => (
        <li key={achievement.name} className="achievements__item">
          <img
            className={`achievements__item-image ${!achievement.unlocked ? "achievements__item-image--locked" : ""}`}
            src={achievement.icon}
            alt={achievement.displayName}
            loading="lazy"
            decoding="async"
          />

          <div className="achievements__item-content">
            <h4 className="achievements__item-title">
              {achievement.hidden && (
                <span
                  className="achievements__item-hidden-icon"
                  title={t("hidden_achievement_tooltip")}
                >
                  <EyeClosedIcon size={12} />
                </span>
              )}
              {achievement.displayName}
              {achievement.hardcoreUnlockTime != null && (
                <span
                  className="achievements__item-hardcore-badge"
                  title={t("hardcore_unlocked_at", {
                    date: formatDateTime(achievement.hardcoreUnlockTime),
                  })}
                >
                  {t("hardcore")}
                </span>
              )}
            </h4>
            {achievement.hiddenDescription &&
            !revealed.includes(achievement.name) ? (
              <button
                type="button"
                className="achievements__item-reveal"
                onClick={() => setRevealed([...revealed, achievement.name])}
              >
                {t("reveal_description")}
              </button>
            ) : (
              <p>{achievement.description ?? achievement.hiddenDescription}</p>
            )}
            {achievement.unlocked ? (
              <span
                className="achievements__item-status achievements__item-status--unlocked"
                title={
                  achievement.unlockTime != null
                    ? t("unlocked_at", {
                        date: formatDateTime(achievement.unlockTime),
                      })
                    : undefined
                }
              >
                <CheckIcon size={12} />
                {achievement.unlockTime != null
                  ? t("unlocked_on", {
                      date: formatDate(achievement.unlockTime),
                    })
                  : t("filter_unlocked")}
              </span>
            ) : (
              <span className="achievements__item-status">
                <LockIcon size={12} />
                {t("locked")}
              </span>
            )}
            {achievement.globalUnlockPercentage != null && (
              <span className="achievements__item-rarity">
                {t("rarity", { percent: achievement.globalUnlockPercentage })}
              </span>
            )}
          </div>

          <div className="achievements__item-meta">
            {achievement.unlocked && achievement.imageUrl && (
              <button
                type="button"
                className="achievements__item-souvenir"
                onClick={() =>
                  setSouvenir({
                    src: achievement.imageUrl!,
                    alt: t("souvenir_alt", {
                      achievement: achievement.displayName,
                    }),
                  })
                }
                title={t("view_souvenir")}
              >
                <img
                  className="achievements__item-souvenir-image"
                  src={achievement.imageUrl}
                  alt={t("souvenir_alt", {
                    achievement: achievement.displayName,
                  })}
                  loading="lazy"
                  decoding="async"
                />

                <span className="achievements__item-souvenir-overlay">
                  <SearchIcon size={20} />
                </span>
              </button>
            )}

            <div className="achievements__item-meta-details">
              {SHOW_ACHIEVEMENT_POINTS &&
                (achievement.points != undefined ? (
                  <div
                    className="achievements__item-points"
                    title={t("achievement_earn_points", {
                      points: achievement.points,
                    })}
                  >
                    <HydraIcon className="achievements__item-points-icon" />
                    <p className="achievements__item-points-value">
                      {achievement.points}
                    </p>
                  </div>
                ) : (
                  <div
                    className="achievements__item-points achievements__item-points--locked"
                    title={t("achievement_earn_points", { points: "???" })}
                  >
                    <HydraIcon className="achievements__item-points-icon" />
                    <p className="achievements__item-points-value">???</p>
                  </div>
                ))}
            </div>
          </div>
        </li>
      ))}

      <FullscreenMediaModal
        visible={souvenir !== null}
        src={souvenir?.src}
        alt={souvenir?.alt}
        upscale
        onClose={() => setSouvenir(null)}
      />
    </ul>
  );
}
