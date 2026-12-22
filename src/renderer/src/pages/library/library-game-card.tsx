import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { LibraryGame } from "@types";
import {
  cachedImage,
  iconImage,
  getDisplayedPlayTimeInMilliseconds,
} from "@shared";
import cn from "classnames";
import {
  useGameCard,
  useCoverPoster,
  isAnimatedCoverCandidate,
  useAppSelector,
  useAnimatedSourceWarmup,
  usePrefetchGame,
  useProtonDB,
} from "@renderer/hooks";
import {
  CLASSICS_PS_PLATFORM_LABELS,
  isMobile,
  isGameReadyToPlay,
  resolveClassicsBadge,
  shouldShowSteamLibraryBadge,
} from "@renderer/helpers";
import {
  AchievementProgress,
  ArtFallback,
  ProtonDBBadge,
  SteamLibraryBadge,
  toProtonTier,
} from "@renderer/components";
import { GameVisibilityBadge } from "@renderer/components/game-visibility-badge/game-visibility-badge";
import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ClockIcon,
  AlertFillIcon,
  CheckCircleFillIcon,
} from "@primer/octicons-react";
import {
  EMULATOR_ICONS,
  RETROARCH_EMULATOR_ICON,
} from "@renderer/pages/settings/emulation/emulator-icons";
import "./library-game-card.scss";
import { logger } from "@renderer/logger";
import { FriendsPlayingBadge } from "./friends-playing-badge";
import { linkedLauncherIds } from "./linked-games";

// Widest a card gets, in CSS pixels. Larger covers cost decode time and memory for nothing.
const COVER_SIZE = isMobile ? 200 : 300;
const MINI_COVER_SIZE = isMobile ? 80 : 170;

interface LibraryGameCardProps {
  game: LibraryGame;
  /** Mini view: the cover alone, title on hover; badges would not fit. */
  mini?: boolean;
  onContextMenu: (
    game: LibraryGame,
    position: { x: number; y: number }
  ) => void;
  onShowTooltip?: (gameId: string) => void;
  onHideTooltip?: () => void;
}

/** Turns a stored cover URL or path into something an <img> can load, scaled to `size` if given. */
export const resolveImageSource = (
  imageUrl: string | null | undefined,
  size?: number
): string => {
  if (!imageUrl) return "";

  const trimmedImageUrl = imageUrl.trim();
  if (!trimmedImageUrl) return "";

  if (
    trimmedImageUrl.startsWith("http://") ||
    trimmedImageUrl.startsWith("https://")
  ) {
    return size
      ? iconImage(trimmedImageUrl, size)
      : cachedImage(trimmedImageUrl);
  }

  if (
    trimmedImageUrl.startsWith("data:") ||
    trimmedImageUrl.startsWith("blob:")
  ) {
    return trimmedImageUrl;
  }

  if (trimmedImageUrl.startsWith("local:")) {
    const normalizedLocalPath = trimmedImageUrl
      .slice("local:".length)
      .replaceAll("\\", "/");
    return `local:${normalizedLocalPath}`;
  }

  const normalizedPath = trimmedImageUrl.replaceAll("\\", "/");
  if (/^[A-Za-z]:\//.test(normalizedPath) || normalizedPath.startsWith("/")) {
    return `local:${normalizedPath}`;
  }

  return normalizedPath;
};

export const LibraryGameCard = memo(function LibraryGameCard({
  game,
  mini = false,
  onContextMenu,
}: Readonly<LibraryGameCardProps>) {
  const { t } = useTranslation("library");
  const { formatPlayTime, handleCardClick, handleContextMenuClick } =
    useGameCard(game, onContextMenu);

  const userPreferences = useAppSelector(
    (state) => state.userPreferences.value
  );
  const hideBadges = userPreferences?.hideLibraryGameBadges ?? false;
  const hideReadySizeBadges =
    userPreferences?.hideLibraryReadySizeBadges ?? false;
  const hideClassicsBadges =
    userPreferences?.hideLibraryClassicsBadges ?? false;
  const showSteamLibraryBadge = shouldShowSteamLibraryBadge(
    game,
    userPreferences?.hideSteamLibraryBadges
  );
  const hideAchievementProgress =
    userPreferences?.hideLibraryAchievementProgress ?? false;
  const autoplayAnimatedArtwork =
    userPreferences?.autoplayAnimatedArtwork ?? false;

  const isInstalled = isGameReadyToPlay(game);
  const prefetch = usePrefetchGame(game.shop, game.objectId);
  // Hidden badges skip the request entirely.
  const protonTier = toProtonTier(
    useProtonDB(hideBadges || mini ? undefined : game.shop, game.objectId).data
      ?.tier
  );
  const linkedLaunchers = linkedLauncherIds(game)
    .map((id) => t(`launcher_${id}`))
    .join(" · ");

  const hasPickedCover = Boolean(game.selectedArtworkTypes?.includes("grid"));

  const candidates = [
    { url: game.customCoverImageUrl, isChosenCover: true }, // Level 0
    { url: game.coverImageUrl, isChosenCover: hasPickedCover }, // Level 1
    { url: game.libraryImageUrl, isChosenCover: false }, // Level 2
    { url: game.iconUrl, isChosenCover: false }, // Level 3
  ].filter(
    // Steam games share one URL for cover and icon; a repeated src never fires a second onError.
    ({ url }, index, all) =>
      url &&
      url.trim() !== "" &&
      all.findIndex((other) => other.url === url) === index
  );

  const sources = candidates.map(({ url }) => url);

  const [fallbackIndex, setFallbackIndex] = useState(0);
  const [imageError, setImageError] = useState(false);

  const coverSize = mini ? MINI_COVER_SIZE : COVER_SIZE;
  const activeImageSource = resolveImageSource(
    sources[fallbackIndex],
    coverSize
  );
  const isChosenCoverActive = Boolean(candidates[fallbackIndex]?.isChosenCover);

  const rawActiveSource = sources[fallbackIndex];
  const isAnimatedCover = isAnimatedCoverCandidate(rawActiveSource);
  const coverPoster = useCoverPoster(rawActiveSource, isAnimatedCover);
  const [isCoverHovered, setIsCoverHovered] = useState(false);
  const shouldHoldFrame =
    isAnimatedCover && !isCoverHovered && !autoplayAnimatedArtwork;
  const isAwaitingPoster = shouldHoldFrame && coverPoster === undefined;

  useAnimatedSourceWarmup(
    activeImageSource,
    isAnimatedCover && !autoplayAnimatedArtwork && Boolean(coverPoster)
  );
  const displayImageSource =
    shouldHoldFrame && coverPoster
      ? resolveImageSource(coverPoster, coverSize)
      : activeImageSource;

  const { label: classicsPlatformLabel, icon: classicsEmulatorIcon } =
    resolveClassicsBadge(
      game.shop,
      game.platform,
      CLASSICS_PS_PLATFORM_LABELS,
      {
        emulatorIcons: EMULATOR_ICONS,
        retroarchIcon: RETROARCH_EMULATOR_ICON,
      }
    );

  const showPlatformBadge =
    !hideClassicsBadges && Boolean(classicsPlatformLabel);
  const showReadyBadge = !hideReadySizeBadges && isInstalled;

  // Mini shows no tinted text, and reading the tint loads the cover a second time.
  const handleCoverLoad = mini ? undefined : tintFromArt;

  const handleImageError = () => {
    logger.warn(`Image failed to load for ${game.title}`, {
      failedUrl: sources[fallbackIndex],
      level: fallbackIndex,
    });

    if (fallbackIndex < sources.length - 1) {
      setFallbackIndex((prevIndex) => prevIndex + 1);
    } else {
      setImageError(true);
    }
  };

  useEffect(() => {
    setFallbackIndex(0);
    setImageError(false);
  }, [
    game.id,
    game.customCoverImageUrl,
    game.coverImageUrl,
    game.libraryImageUrl,
    game.iconUrl,
  ]);

  const renderCoverMedia = () => {
    if (imageError || !activeImageSource) {
      return (
        <div className="library-game-card__cover-placeholder">
          <ArtFallback title={game.title} />
        </div>
      );
    }

    if (isAwaitingPoster) {
      return <div className="library-game-card__cover-placeholder" />;
    }

    if (game.shop === "launchbox" && !isChosenCoverActive) {
      return (
        <div className="library-game-card__classics-cover">
          <img
            src={displayImageSource}
            alt=""
            aria-hidden="true"
            className="library-game-card__classics-backdrop"
            loading="lazy"
            decoding="async"
            onError={handleImageError}
          />
          <img
            src={displayImageSource}
            alt={game.title}
            className="library-game-card__classics-image"
            loading="lazy"
            decoding="async"
            onLoad={handleCoverLoad}
            onError={handleImageError}
          />
        </div>
      );
    }

    return (
      <img
        src={displayImageSource}
        alt={game.title}
        className={`library-game-card__game-image ${
          isChosenCoverActive ? "library-game-card__game-image--contain" : ""
        }`}
        loading="lazy"
        decoding="async"
        onLoad={handleCoverLoad}
        onError={handleImageError}
      />
    );
  };

  return (
    <button
      type="button"
      data-art-tint
      onMouseEnter={() => {
        setIsCoverHovered(true);
        prefetch.onMouseEnter();
      }}
      onMouseLeave={() => {
        setIsCoverHovered(false);
        prefetch.onMouseLeave();
      }}
      className={cn("library-game-card__wrapper", {
        "library-game-card__wrapper--mini": mini,
      })}
      title={mini ? game.title : undefined}
      onClick={handleCardClick}
      onContextMenu={handleContextMenuClick}
    >
      {!mini && (
        <div
          className={cn("library-game-card__overlay", {
            "library-game-card__overlay--classics":
              game.shop === "launchbox" && !isChosenCoverActive,
            "library-game-card__overlay--no-fade":
              hideAchievementProgress ||
              ((game.achievementCount ?? 0) === 0 &&
                (game.unlockedAchievementCount ?? 0) === 0),
          })}
        >
          <div className="library-game-card__top-section">
            <div className="library-game-card__top-left">
              <GameVisibilityBadge
                isHiddenFromOthers={game.isHiddenFromOthers}
                isConcealed={game.isConcealed}
              />
              {!hideBadges && (
                <div className="library-game-card__playtime">
                  {game.hasManuallyUpdatedPlaytime ? (
                    <AlertFillIcon
                      size={11}
                      className="library-game-card__manual-playtime"
                    />
                  ) : (
                    <ClockIcon size={11} />
                  )}
                  <span className="library-game-card__playtime-long">
                    {formatPlayTime(getDisplayedPlayTimeInMilliseconds(game))}
                  </span>
                  <span className="library-game-card__playtime-short">
                    {formatPlayTime(
                      getDisplayedPlayTimeInMilliseconds(game),
                      true
                    )}
                  </span>
                </div>
              )}
              {!hideBadges && linkedLaunchers && (
                <div className="library-game-card__playtime">
                  <span>{linkedLaunchers}</span>
                </div>
              )}
            </div>

            {(showSteamLibraryBadge ||
              showPlatformBadge ||
              showReadyBadge ||
              protonTier) && (
              <div className="library-game-card__top-right">
                {showSteamLibraryBadge && <SteamLibraryBadge />}

                {protonTier && <ProtonDBBadge badge={protonTier} />}

                {showPlatformBadge && (
                  <div className="library-game-card__classics-badges">
                    <span className="library-game-card__platform-badge">
                      {classicsPlatformLabel}
                    </span>
                  </div>
                )}

                {showReadyBadge && (
                  <div
                    className={cn("library-game-card__installed-badge", {
                      "library-game-card__installed-badge--classics":
                        classicsEmulatorIcon,
                    })}
                    title={t("installed_tooltip")}
                  >
                    {classicsEmulatorIcon ? (
                      <img
                        src={classicsEmulatorIcon}
                        alt=""
                        className="library-game-card__installed-emulator-icon"
                      />
                    ) : (
                      <CheckCircleFillIcon
                        size={11}
                        className="library-game-card__installed-icon"
                      />
                    )}
                    <span className="library-game-card__installed-text">
                      {t("installed")}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {!hideAchievementProgress &&
            ((game.achievementCount ?? 0) > 0 ||
              (game.unlockedAchievementCount ?? 0) > 0) && (
              <AchievementProgress
                achievementCount={game.achievementCount ?? 0}
                unlockedAchievementCount={game.unlockedAchievementCount ?? 0}
                classNamePrefix="library-game-card"
                label={`${game.title} achievements`}
              />
            )}
        </div>
      )}

      <FriendsPlayingBadge game={game} />
      {renderCoverMedia()}
    </button>
  );
});
