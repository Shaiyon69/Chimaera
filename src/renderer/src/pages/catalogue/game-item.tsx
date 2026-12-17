import { buildGameDetailsPath } from "@renderer/helpers";
import {
  useAppSelector,
  useLibrary,
  usePrefetchGame,
  useProtonDB,
} from "@renderer/hooks";
import { useMemo, useState, useEffect } from "react";
import { Link } from "@renderer/components/link/link";

import "./game-item.scss";
import { useTranslation } from "react-i18next";
import { CatalogueSearchResult } from "@types";
import { QuestionIcon, PlusIcon, CheckIcon } from "@primer/octicons-react";
import cn from "classnames";
import {
  ProtonDBBadge,
  toProtonTier,
} from "@renderer/components/protondb-badge/protondb-badge";

export interface GameItemProps {
  game: CatalogueSearchResult;
}

export function GameItem({ game }: GameItemProps) {
  const { i18n, t } = useTranslation("game_details");

  const language = i18n.language.split("-")[0];

  const { steamGenres } = useAppSelector((state) => state.catalogueSearch);

  const [isAddingToLibrary, setIsAddingToLibrary] = useState(false);

  const [added, setAdded] = useState(false);

  const { library, updateLibrary } = useLibrary();

  useEffect(() => {
    const exists = library.some(
      (libItem) =>
        libItem.shop === game.shop && libItem.objectId === game.objectId
    );
    setAdded(exists);
  }, [library, game.shop, game.objectId]);

  const addGameToLibrary = async () => {
    if (added || isAddingToLibrary) return;

    setIsAddingToLibrary(true);

    try {
      await window.electron.addGameToLibrary(
        game.shop,
        game.objectId,
        game.title,
        game.platform ?? null
      );
      updateLibrary();
    } catch (error) {
      console.error(error);
    } finally {
      setIsAddingToLibrary(false);
    }
  };

  const genres = useMemo(() => {
    return game.genres?.map((genre) => {
      const index = steamGenres["en"]?.findIndex(
        (steamGenre) => steamGenre === genre
      );

      if (
        index !== undefined &&
        steamGenres[language] &&
        steamGenres[language][index]
      ) {
        return steamGenres[language][index];
      }

      return genre;
    });
  }, [game.genres, language, steamGenres]);

  const libraryImage = useMemo(() => {
    if (game.libraryImageUrl) {
      return (
        <img
          className="game-item__cover"
          src={game.libraryImageUrl}
          alt=""
          loading="lazy"
        />
      );
    }

    return (
      <div className="game-item__cover-placeholder">
        <QuestionIcon size={28} />
      </div>
    );
  }, [game.libraryImageUrl]);

  const rawProtonValue =
    game.tier ??
    game.bestReportedTier ??
    game.protondbSupportBadge ??
    game.protondbSupportBadges?.[0] ??
    null;
  const prefetch = usePrefetchGame(game.shop, game.objectId);
  const searchTier = toProtonTier(rawProtonValue);
  // Search results only carry a tier for some games; Steam ones without it ask ProtonDB.
  const lookedUp = useProtonDB(
    searchTier ? undefined : game.shop,
    game.objectId
  );
  const protonBadge = searchTier ?? toProtonTier(lookedUp.data?.tier);

  return (
    <article className="game-item">
      {game.libraryImageUrl && (
        <img
          className="game-item__backdrop"
          src={game.libraryImageUrl}
          alt=""
          loading="lazy"
        />
      )}
      <Link
        to={buildGameDetailsPath(game)}
        className="game-item__content-link"
        {...prefetch}
      >
        <div className="game-item__cover-wrapper">
          {libraryImage}

          {protonBadge && (
            <div className="game-item__compatibility-badge-group">
              <ProtonDBBadge badge={protonBadge} />
            </div>
          )}
        </div>

        <div className="game-item__details">
          <span className="game-item__title">{game.title}</span>
          {genres && genres.length > 0 ? (
            <span className="game-item__genres">{genres.join(", ")}</span>
          ) : (
            <span className="game-item__genres game-item__genres--empty">
              {t("no_genres", { ns: "catalogue" })}
            </span>
          )}
        </div>
      </Link>
      <button
        type="button"
        className={cn("game-item__plus-wrapper", {
          "game-item__plus-wrapper--added": added,
        })}
        onClick={addGameToLibrary}
        title={added ? t("already_in_library") : t("add_to_library")}
        aria-label={added ? t("already_in_library") : t("add_to_library")}
        disabled={added || isAddingToLibrary}
      >
        {added ? <CheckIcon size={16} /> : <PlusIcon size={16} />}
      </button>
    </article>
  );
}
