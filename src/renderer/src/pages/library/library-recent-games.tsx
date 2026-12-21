import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Trophy } from "lucide-react";
import type { LibraryGame } from "@types";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { useDate } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { GameBadge } from "./library-game-row";

interface LibraryRecentGamesProps {
  games: LibraryGame[];
}

// Fills the space under the continue card: other recent games with trophy progress.
export function LibraryRecentGames({
  games,
}: Readonly<LibraryRecentGamesProps>) {
  const { t } = useTranslation("library");
  const navigate = useNavigate();
  const { formatDistance } = useDate();

  if (games.length === 0) return null;

  return (
    <section className="library-recent">
      <h2 className="library-recent__heading">{t("recently_played")}</h2>
      <ul className="library-recent__list">
        {games.map((game) => {
          const total = game.achievementCount ?? 0;
          const unlocked = game.unlockedAchievementCount ?? 0;
          return (
            <li key={game.id}>
              <button
                type="button"
                className="library-recent__item"
                data-art-tint
                onClick={() => navigate(buildGameDetailsPath(game))}
              >
                <GameBadge game={game} size={40} onLoad={tintFromArt} />
                <span className="library-recent__text">
                  <span className="library-recent__title">{game.title}</span>
                  <span className="library-recent__sub">
                    {formatDistance(game.lastTimePlayed!, new Date(), {
                      addSuffix: true,
                    })}
                  </span>
                </span>
                {total > 0 && (
                  <span
                    className="library-recent__trophies"
                    title={t("trophies")}
                  >
                    <Trophy size={14} aria-hidden />
                    {unlocked}/{total}
                    <span
                      className="library-recent__bar"
                      role="progressbar"
                      aria-label={t("trophies")}
                      aria-valuenow={unlocked}
                      aria-valuemin={0}
                      aria-valuemax={total}
                    >
                      <span style={{ width: `${(unlocked / total) * 100}%` }} />
                    </span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
