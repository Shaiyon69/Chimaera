import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { AchievementProgress } from "@renderer/components";
import { buildGameDetailsPath } from "@renderer/helpers";
import { useDate } from "@renderer/hooks";
import { usePlayTimeFormat } from "@renderer/hooks/use-game-card";
import { logger } from "@renderer/logger";
import type { LibraryGame, SteamNewsItem, UserAchievement } from "@types";

import { recentPlayTime } from "./overlay-core";
import { OverlayWindow, type WindowFrame } from "./overlay-window";

const LATEST_UNLOCKS = 5;
const LATEST_NEWS = 3;

/** Playtime, the newest unlocks and the newest news of the running game. */
export function OverlayOverview({
  frame,
  game,
  session,
  achievements,
  onVisit,
  onOpenApp,
}: Readonly<{
  frame: WindowFrame;
  game: LibraryGame;
  session: number;
  achievements: UserAchievement[] | null;
  onVisit: (url: string) => void;
  onOpenApp: (path: string) => void;
}>) {
  const { t } = useTranslation("overlay");
  const { t: tg } = useTranslation("game_details");
  const formatPlayTime = usePlayTimeFormat();
  const { formatDate } = useDate();
  const [recent, setRecent] = useState<number | null>(null);
  const [news, setNews] = useState<SteamNewsItem[]>([]);
  const { shop, objectId } = game;

  useEffect(() => {
    let cancelled = false;
    window.electron
      .getPlaySessions(shop, objectId)
      .then(
        (sessions) =>
          !cancelled && setRecent(recentPlayTime(sessions, Date.now()))
      )
      .catch((err) => logger.error("Failed to load play sessions", err));
    if (shop === "steam") {
      window.electron
        .getSteamNews(objectId)
        .then((items) => !cancelled && setNews(items.slice(0, LATEST_NEWS)))
        .catch((err) => logger.error("Failed to load Steam news", err));
    }
    return () => {
      cancelled = true;
    };
  }, [shop, objectId]);

  const unlocked = (achievements ?? []).filter((a) => a.unlocked);
  const newest = [...unlocked]
    .sort((a, b) => (b.unlockTime ?? 0) - (a.unlockTime ?? 0))
    .slice(0, LATEST_UNLOCKS);

  return (
    <OverlayWindow frame={frame}>
      <h2 className="overlay__title">{t("panel_overview")}</h2>
      <div className="overlay__sections">
        <dl className="overlay__facts">
          <div>
            <dt>{t("this_session")}</dt>
            <dd>{formatPlayTime(session)}</dd>
          </div>
          {recent !== null && (
            <div>
              <dt>{t("last_two_weeks")}</dt>
              <dd>{formatPlayTime(recent + session)}</dd>
            </div>
          )}
          <div>
            <dt>{t("total_playtime")}</dt>
            <dd>{formatPlayTime(game.playTimeInMilliseconds)}</dd>
          </div>
        </dl>
        {achievements && achievements.length > 0 && (
          <section>
            <AchievementProgress
              achievementCount={achievements.length}
              unlockedAchievementCount={unlocked.length}
              classNamePrefix="overlay"
              label={t("achievements")}
            />
            <ul className="overlay__unlocks">
              {newest.map(({ name, displayName, icon }) => (
                <li key={name}>
                  <img
                    src={icon}
                    alt={displayName}
                    title={displayName}
                    width={44}
                    height={44}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
        {news.length > 0 && (
          <section>
            <div className="overlay__subtitle">
              <h3>{tg("news")}</h3>
            </div>
            <ul className="overlay__list">
              {news.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="overlay__chat"
                    onClick={() => onVisit(item.url)}
                  >
                    <span className="overlay__chat-text">
                      <span className="overlay__news-title">{item.title}</span>
                      <span className="overlay__preview">
                        {formatDate(item.publishedAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <button
        type="button"
        className="overlay__choice overlay__choice--wide"
        onClick={() => onOpenApp(buildGameDetailsPath(game))}
      >
        {t("open_game_page")}
      </button>
    </OverlayWindow>
  );
}
