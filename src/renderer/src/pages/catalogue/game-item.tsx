import { buildGameDetailsPath } from "@renderer/helpers";
import {
  useAppSelector,
  useGamePrice,
  useLibrary,
  usePrefetchGame,
  useProtonDB,
} from "@renderer/hooks";
import Skeleton from "react-loading-skeleton";
import { memo, useMemo, useState, useEffect } from "react";
import { Link } from "@renderer/components/link/link";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { OwnedTag, PriceTag } from "@renderer/components/price-tag/price-tag";

import { logger } from "@renderer/logger";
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
  wide?: boolean;
}

// Memoised: a filter click re-renders the page while the old results still show.
export const GameItem = memo(function GameItem({ game, wide }: GameItemProps) {
  const { i18n, t } = useTranslation("game_details");

  const language = i18n.language.split("-")[0];

  const { steamGenres } = useAppSelector((state) => state.catalogueSearch);

  const [isAddingToLibrary, setIsAddingToLibrary] = useState(false);

  const [added, setAdded] = useState(false);
  const [owned, setOwned] = useState(false);
  const priceEntry = useGamePrice(game.shop === "steam" ? game.objectId : null);

  const { library, updateLibrary } = useLibrary();

  useEffect(() => {
    const libraryGame = library.find(
      (libItem) =>
        libItem.shop === game.shop && libItem.objectId === game.objectId
    );
    setAdded(Boolean(libraryGame));
    setOwned(libraryGame?.hasActiveSteamImport === true);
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
      logger.error("Failed to add game to library", error);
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

  // The header picture is too small for a big card.
  const coverUrl = (wide && priceEntry?.capsuleImage) || game.libraryImageUrl;

  const libraryImage = useMemo(() => {
    if (coverUrl) {
      return (
        <img
          className="game-item__cover"
          src={coverUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={tintFromArt}
        />
      );
    }

    return (
      <div className="game-item__cover-placeholder">
        <QuestionIcon size={28} />
      </div>
    );
  }, [coverUrl]);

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
    <article
      className={cn("game-item", { "game-item--wide": wide })}
      data-art-tint
    >
      {game.libraryImageUrl && (
        <img
          className="game-item__backdrop"
          src={game.libraryImageUrl}
          alt=""
          loading="lazy"
          decoding="async"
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
          <span className="game-item__title-row owned-row">
            <span className="game-item__title">{game.title}</span>
            {owned && <OwnedTag />}
          </span>
          {genres && genres.length > 0 ? (
            <span className="game-item__genres">{genres.join(", ")}</span>
          ) : (
            <span className="game-item__genres game-item__genres--empty">
              {t("no_genres", { ns: "catalogue" })}
            </span>
          )}
          <PriceTag
            entry={priceEntry}
            owned={owned}
            className="game-item__price"
          />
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
});

/** Same boxes as GameItem: cover, title, genres, price. */
export function GameItemSkeleton() {
  return (
    <div className="game-item" data-entered="seen" aria-hidden="true">
      <div className="skeleton game-item__cover-wrapper" />
      <div className="game-item__details">
        <span className="game-item__title">
          <Skeleton width={150} />
        </span>
        <span className="game-item__genres">
          <Skeleton width={110} />
        </span>
        <span className="price-tag game-item__price">
          <Skeleton width={56} />
        </span>
      </div>
    </div>
  );
}
