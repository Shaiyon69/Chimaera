import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { LibraryGame } from "@types";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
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
      title={game.title}
      onClick={() => navigate(buildGameDetailsPath(game))}
    >
      <span className="home__recent-art">
        <GameArt
          sources={[
            game.customCoverImageUrl,
            game.coverImageUrl,
            game.libraryImageUrl,
            game.customHeroImageUrl,
            game.libraryHeroImageUrl,
            game.iconUrl,
          ]}
          size={300}
          loading="lazy"
          fallback={<ArtFallback title={game.title} />}
        />
      </span>
      <span className="home__recent-name">{game.title}</span>
      {playTime > 0 && (
        <span className="home__recent-time">
          {t("time_played", { time: formatPlayTime(playTime) })}
        </span>
      )}
    </button>
  );
}

/** Steam library's "Recent games" shelf: portrait covers with the full title under each. */
export function RecentGames({ games }: Readonly<{ games: LibraryGame[] }>) {
  const { t } = useTranslation("home");
  if (!games.length) return null;

  return (
    <section className="home__recent" aria-labelledby="home-recent-heading">
      <h2 id="home-recent-heading" className="home__heading">
        {t("recent_games")}
      </h2>
      <div className="home__recent-row">
        {games.map((game) => (
          <RecentGame key={game.id} game={game} />
        ))}
      </div>
    </section>
  );
}
