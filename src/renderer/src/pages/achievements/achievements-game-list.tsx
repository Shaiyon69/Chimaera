import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { iconImage } from "@shared";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { buildGameAchievementPath } from "@renderer/helpers";
import { tintFor } from "@renderer/pages/library/library-game-row";

interface AchievementsGameListProps {
  objectId: string | null;
}

// Library games that have achievements, so the page can switch games without going back.
export function AchievementsGameList({
  objectId,
}: Readonly<AchievementsGameListProps>) {
  const { t } = useTranslation("achievement");
  const { library } = useLibrary();

  const games = useMemo(
    () =>
      library
        .filter((game) => !game.isDeleted && (game.achievementCount ?? 0) > 0)
        .sort(
          (a, b) =>
            (b.unlockedAchievementCount ?? 0) / b.achievementCount! -
              (a.unlockedAchievementCount ?? 0) / a.achievementCount! ||
            a.title.localeCompare(b.title)
        ),
    [library]
  );
  const total = games.reduce(
    (sum, game) => sum + (game.unlockedAchievementCount ?? 0),
    0
  );

  if (games.length === 0) return null;

  return (
    <nav className="achievements-games" aria-label={t("your_games")}>
      <h2 className="achievements-games__title">
        {t("your_games_count", { count: total })}
      </h2>
      {games.map((game) => {
        const unlocked = game.unlockedAchievementCount ?? 0;
        const count = game.achievementCount!;
        const active = game.objectId === objectId;
        const [bg, fg] = tintFor(game.title);
        const icon = game.customIconUrl || game.iconUrl;
        return (
          <Link
            key={game.id}
            to={buildGameAchievementPath(game)}
            className={`achievements-games__row ${active ? "achievements-games__row--active" : ""}`}
            data-art-tint
            aria-current={active ? "page" : undefined}
          >
            <span
              className="achievements-games__badge"
              style={{ background: bg, color: fg }}
              aria-hidden="true"
            >
              {icon ? (
                <img
                  src={iconImage(icon, 44)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onLoad={tintFromArt}
                />
              ) : (
                game.title.trim().charAt(0).toUpperCase()
              )}
            </span>
            <span className="achievements-games__text">
              <span className="achievements-games__name">{game.title}</span>
              <span className="achievements-games__count">
                {t("trophies_of", { unlocked, count })}
              </span>
            </span>
            <span className="achievements-games__percent">
              {Math.round((unlocked / count) * 100)}%
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
