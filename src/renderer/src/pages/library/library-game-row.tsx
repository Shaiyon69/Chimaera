import { memo, type ReactEventHandler } from "react";
import { useTranslation } from "react-i18next";
import {
  CircleCheck,
  CloudDownload,
  Download,
  EllipsisVertical,
  Play,
} from "lucide-react";
import type { LibraryGame } from "@types";
import {
  AchievementProgress,
  ConfirmationModal,
  useGameActions,
} from "@renderer/components";
import { canPlayGame } from "@renderer/components/game-context-menu/use-game-actions";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { isAndroidApp, isMobileLayout, isTouch } from "@renderer/device";
import { useAppSelector, useGameCard } from "@renderer/hooks";
import { getDisplayedPlayTimeInMilliseconds, iconImage } from "@shared";
import { FriendsPlayingBadge } from "./friends-playing-badge";
import { resolveImageSource } from "@renderer/components/game-art/image-source";
import { usePcAction, usePcRemote } from "./use-pc-action";

// Short side of the row art in CSS pixels; a phone row shows a strip about 285 by 81.
const ART_SIZE = isMobileLayout() ? 120 : 400;

// Scalloped badge tints from the Orion boards: [fill, letter].
export const ROW_TINTS = [
  ["#bfe3b8", "#263d2a"],
  ["#f5b8bd", "#43262a"],
  ["#f0d49c", "#3f3420"],
  ["#b9d1f5", "#1f3048"],
  ["#dfe6a6", "#3a3f22"],
  ["#e8c4c4", "#3a2a2a"],
  ["#b9dcef", "#20343f"],
] as const;

export const tintFor = (title: string) => {
  let hash = 0;
  for (const ch of title) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return ROW_TINTS[Math.abs(hash) % ROW_TINTS.length];
};

export function GameBadge({
  game,
  size = 56,
  onLoad,
}: Readonly<{
  game: Pick<LibraryGame, "title" | "iconUrl" | "customIconUrl">;
  size?: number;
  onLoad?: ReactEventHandler<HTMLImageElement>;
}>) {
  const [fill, ink] = tintFor(game.title ?? "");
  const iconUrl = game.customIconUrl ?? game.iconUrl;
  const icon = /^https?:/i.test(iconUrl ?? "")
    ? iconImage(iconUrl, size)
    : resolveImageSource(iconUrl);

  return (
    <span
      className="library-row__badge"
      style={{ width: size, height: size, background: fill, color: ink }}
      aria-hidden="true"
    >
      {icon ? (
        <img src={icon} alt="" loading="lazy" onLoad={onLoad} />
      ) : (
        (game.title ?? "?").trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}

/** Its own component so phones, which cannot launch PC games, skip its hooks on every row. */
function LibraryRowAction({ game }: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("library");
  const { t: tDetails } = useTranslation("game_details");
  const {
    canPlay,
    isGameRunning,
    rpcs3ConfirmPending,
    handlePlayGame,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);

  const label = isGameRunning
    ? tDetails("playing_now")
    : canPlay
      ? t("play")
      : tDetails("install");

  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={label}
        className={`library-row__action${canPlay ? " library-row__action--play" : ""}`}
        onClick={handlePlayGame}
        disabled={isGameRunning}
      >
        {canPlay ? (
          <Play size={18} fill="currentColor" aria-hidden="true" />
        ) : (
          <Download size={18} aria-hidden="true" />
        )}
      </button>
      <ConfirmationModal
        visible={rpcs3ConfirmPending !== null}
        title={tDetails("rpcs3_already_running_title")}
        descriptionText={tDetails("rpcs3_already_running_description")}
        confirmButtonLabel={tDetails("rpcs3_already_running_confirm")}
        cancelButtonLabel={tDetails("cancel")}
        onClose={handleCancelRpcs3Launch}
        onConfirm={handleConfirmRpcs3Launch}
      />
    </>
  );
}

/** The phone's button: the game starts, or Steam installs it, on the PC. */
function PcRowAction({ game }: Readonly<{ game: LibraryGame }>) {
  const action = usePcAction(game);
  if (!action) return null;
  const { canLaunch, label, Icon, disabled, onClick } = action;

  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`library-row__action${canLaunch ? " library-row__action--play" : ""}`}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}

interface LibraryGameRowProps {
  game: LibraryGame;
  onContextMenu: (
    game: LibraryGame,
    position: { x: number; y: number }
  ) => void;
}

export const LibraryGameRow = memo(function LibraryGameRow({
  game,
  onContextMenu,
}: Readonly<LibraryGameRowProps>) {
  const { t } = useTranslation("library");
  const {
    formatPlayTime,
    handleCardClick,
    handleContextMenuClick,
    handleMenuButtonClick,
  } = useGameCard(game, onContextMenu);
  // Only this game's progress, so a download does not re-render every row.
  const liveProgress = useAppSelector(({ download: { lastPacket } }) =>
    lastPacket?.gameId === game.id ? lastPacket.progress : null
  );
  const hideAchievementProgress = useAppSelector(
    (state) => state.userPreferences.value?.hideLibraryAchievementProgress
  );

  const isDownloading = game.download?.status === "active";
  const progress = liveProgress ?? game.download?.progress ?? 0;
  const achievementCount = game.achievementCount ?? 0;
  const unlockedAchievementCount = game.unlockedAchievementCount ?? 0;
  const playTime = getDisplayedPlayTimeInMilliseconds(game);

  const remote = usePcRemote();
  // On the phone the library page already answers for the PC.
  const isInstalled = remote ? Boolean(game.executablePath) : canPlayGame(game);
  const showInstalled =
    !isDownloading && (!remote || remote.installed !== null);
  const InstallIcon = isInstalled ? CircleCheck : CloudDownload;
  const installLabel = isInstalled ? t("installed") : t("not_installed");

  const status = isDownloading
    ? `${t("downloading")}, ${Math.round(progress * 100)}%`
    : [
        playTime > 0 ? formatPlayTime(playTime) : null,
        game.favorite ? t("favorites") : null,
      ]
        .filter(Boolean)
        .join(", ");

  return (
    <div
      className="library-row"
      onContextMenu={handleContextMenuClick}
      data-art-tint
    >
      <GameArt
        className="library-row__art"
        sources={[
          game.customHeroImageUrl,
          game.libraryHeroImageUrl,
          game.customCoverImageUrl,
          game.coverImageUrl,
          game.libraryImageUrl,
        ]}
        size={ART_SIZE}
        onLoad={tintFromArt}
        loading="lazy"
      />
      <button
        type="button"
        className="library-row__main"
        onClick={handleCardClick}
      >
        <GameBadge game={game} />
        <span className="library-row__text">
          <span className="library-row__heading">
            <span className="library-row__title" title={game.title}>
              {game.title}
            </span>
            {showInstalled && (
              <span
                className={`library-row__install${isInstalled ? " library-row__install--ready" : ""}`}
                role="img"
                aria-label={installLabel}
                title={installLabel}
              >
                <InstallIcon size={15} aria-hidden="true" />
              </span>
            )}
          </span>
          {status && <span className="library-row__status">{status}</span>}
          {!hideAchievementProgress &&
            (achievementCount > 0 || unlockedAchievementCount > 0) && (
              <AchievementProgress
                achievementCount={achievementCount}
                unlockedAchievementCount={unlockedAchievementCount}
                classNamePrefix="library-row"
                label={t("trophies")}
                trophyIconSize={12}
              />
            )}
        </span>
        <FriendsPlayingBadge game={game} />
      </button>

      {isDownloading ? (
        <span
          className="library-row__progress"
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span style={{ width: `${Math.max(4, progress * 100)}%` }} />
        </span>
      ) : isAndroidApp ? (
        <PcRowAction game={game} />
      ) : (
        <LibraryRowAction game={game} />
      )}

      {/* Phones open the same menu with a long press on the row. */}
      {!isTouch && (
        <button
          type="button"
          className="library-row__more"
          aria-label={t("context_menu_accessible_label")}
          onClick={handleMenuButtonClick}
        >
          <EllipsisVertical size={20} aria-hidden="true" />
        </button>
      )}
    </div>
  );
});
