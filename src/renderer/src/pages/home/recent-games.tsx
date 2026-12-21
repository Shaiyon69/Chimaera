import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { LibraryGame } from "@types";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { useGameCard } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { getDisplayedPlayTimeInMilliseconds } from "@shared";

function RecentGame({ game }: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("home");
  const navigate = useNavigate();
  const { formatPlayTime } = useGameCard(game, () => {});
  const playTime = getDisplayedPlayTimeInMilliseconds(game);

  return (
    <button
      type="button"
      className="home__recent-game"
      data-art-tint
      onClick={() => navigate(buildGameDetailsPath(game))}
    >
      <span className="home__recent-art">
        <GameArt
          sources={[
            game.customHeroImageUrl,
            game.libraryHeroImageUrl,
            game.customCoverImageUrl,
            game.libraryImageUrl,
            game.coverImageUrl,
            game.iconUrl,
          ]}
          size={64}
          onLoad={tintFromArt}
          fallback={<ArtFallback title={game.title} variant="banner" />}
        />
      </span>
      <span className="home__recent-text">
        <span className="home__recent-name">{game.title}</span>
        {playTime > 0 && (
          <span className="home__recent-time">
            {t("time_played", { time: formatPlayTime(playTime) })}
          </span>
        )}
      </span>
    </button>
  );
}

/** The games played before the one in the Continue playing banner. */
export function RecentGames({ games }: Readonly<{ games: LibraryGame[] }>) {
  const { t } = useTranslation("home");
  if (!games.length) return null;

  return (
    <section className="home__recent" aria-label={t("recent_games")}>
      {games.map((game) => (
        <RecentGame key={game.id} game={game} />
      ))}
    </section>
  );
}
