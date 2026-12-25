import { useCallback, useContext, useMemo } from "react";
import { userProfileContext } from "@renderer/context";
import { useTranslation } from "react-i18next";
import { useFormat } from "@renderer/hooks";
import { MAX_MINUTES_TO_SHOW_IN_PLAYTIME } from "@renderer/constants";
import { buildGameDetailsPath, isGameCompleted } from "@renderer/helpers";
import { Link } from "@renderer/components";
import { cachedImage } from "@shared";
import {
  ClockIcon,
  GraphIcon,
  TrophyIcon,
  VerifiedIcon,
} from "@primer/octicons-react";
import type { UserGame } from "@types";
import { BadgesBox } from "./badges-box";
import "./user-stats-box.scss";

const TOP_COUNT = 6;

// Pinned games also appear in the library list; keep each once.
export const uniqueGames = (games: UserGame[]) => {
  const seen = new Set<string>();
  return games.filter((game) => {
    const key = `${game.shop}:${game.objectId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

interface StatRow {
  game: UserGame;
  ratio: number;
  value: string;
}

function useFormatPlayTime() {
  const { t } = useTranslation("user_profile");
  const { numberFormatter } = useFormat();

  return useCallback(
    (playTimeInSeconds: number) => {
      const minutes = playTimeInSeconds / 60;

      if (minutes < MAX_MINUTES_TO_SHOW_IN_PLAYTIME) {
        return t("amount_minutes", {
          amount: minutes.toFixed(0),
          count: Math.round(minutes),
        });
      }

      const hours = minutes / 60;
      return t("amount_hours", { amount: numberFormatter.format(hours) });
    },
    [numberFormatter, t]
  );
}

export function UserStatsBox() {
  const { userStats, userProfile, libraryGames, pinnedGames } =
    useContext(userProfileContext);
  const { t } = useTranslation("user_profile");
  const { numberFormatter } = useFormat();

  const formatPlayTime = useFormatPlayTime();

  const games = useMemo(
    () => uniqueGames([...pinnedGames, ...libraryGames]),
    [pinnedGames, libraryGames]
  );

  const completedCount = useMemo(
    () =>
      games.filter((game) =>
        isGameCompleted(game.achievementCount, game.unlockedAchievementCount)
      ).length,
    [games]
  );

  // shortcut: covers loaded library pages only; switch to a server stat if one appears.
  const averageCompletion = useMemo(() => {
    const tracked = games.filter((game) => game.achievementCount > 0);
    if (tracked.length === 0) return 0;
    const sum = tracked.reduce(
      (total, game) =>
        total +
        Math.min(game.unlockedAchievementCount / game.achievementCount, 1),
      0
    );
    return sum / tracked.length;
  }, [games]);

  if (!userStats) return null;

  const playtime = userStats.totalPlayTimeInSeconds;
  // Games and friends already stand in the hero, so they are not repeated here.
  const stats = [
    {
      key: "achievements",
      icon: <TrophyIcon size={16} />,
      label: t("stat_trophies"),
      value: numberFormatter.format(userStats.unlockedAchievementSum ?? 0),
    },
    {
      key: "average",
      icon: <GraphIcon size={16} />,
      label: t("average_completion"),
      value: `${Math.floor(averageCompletion * 100)}%`,
    },
    {
      key: "completed",
      icon: <VerifiedIcon size={16} />,
      label: t("games_completed"),
      value: numberFormatter.format(completedCount),
    },
    {
      key: "playtime",
      icon: <ClockIcon size={16} />,
      label: t("total_play_time"),
      value: formatPlayTime(playtime.value),
      chip:
        playtime.topPercentile > 0
          ? t("top_percentile", { percentile: playtime.topPercentile })
          : null,
    },
  ];

  return (
    <div className="user-stats">
      <dl className="user-stats__summary">
        {stats.map((stat) => (
          <div key={stat.key} className="user-stats__stat">
            <dt>
              {stat.icon}
              {stat.label}
            </dt>
            <dd>
              {stat.value}
              {stat.chip && (
                <span className="user-stats__chip">{stat.chip}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>

      {Boolean(userProfile?.badges.length) && (
        <section className="user-stats__panel user-stats__panel--badges">
          <h3 className="user-stats__panel-title">
            {t("badges")}
            <span className="user-stats__count">
              {userProfile?.badges.length}
            </span>
          </h3>
          <BadgesBox />
        </section>
      )}
    </div>
  );
}

export function MostPlayedPanel() {
  const { libraryGames, pinnedGames } = useContext(userProfileContext);
  const { t } = useTranslation("user_profile");
  const formatPlayTime = useFormatPlayTime();

  const mostPlayed = useMemo<StatRow[]>(() => {
    const top = uniqueGames([...pinnedGames, ...libraryGames])
      .filter((game) => game.playTimeInSeconds > 0)
      .sort((a, b) => b.playTimeInSeconds - a.playTimeInSeconds)
      .slice(0, TOP_COUNT);
    const max = top[0]?.playTimeInSeconds ?? 1;
    return top.map((game) => ({
      game,
      ratio: game.playTimeInSeconds / max,
      value: formatPlayTime(game.playTimeInSeconds),
    }));
  }, [pinnedGames, libraryGames, formatPlayTime]);

  if (mostPlayed.length === 0) return null;

  return (
    <section className="user-stats__panel">
      <h3 className="user-stats__panel-title">{t("most_played")}</h3>
      <ol className="user-stats__rows">
        {mostPlayed.map(({ game, ratio, value }, index) => {
          const icon = game.customIconUrl ?? game.iconUrl;
          return (
            <li key={`${game.shop}-${game.objectId}`}>
              <Link to={buildGameDetailsPath(game)} className="user-stats__row">
                <span className="user-stats__rank">{index + 1}</span>
                {icon ? (
                  <img
                    className="user-stats__row-icon"
                    src={cachedImage(icon)}
                    alt=""
                  />
                ) : (
                  <span
                    className="user-stats__row-icon user-stats__row-icon--empty"
                    aria-hidden="true"
                  >
                    {game.title.charAt(0)}
                  </span>
                )}
                <span className="user-stats__row-body">
                  <span className="user-stats__row-head">
                    <span className="user-stats__row-title">{game.title}</span>
                    <span className="user-stats__row-value">{value}</span>
                  </span>
                  <span className="user-stats__bar">
                    <span
                      className="user-stats__bar-fill"
                      style={{ width: `${Math.round(ratio * 100)}%` }}
                    />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
