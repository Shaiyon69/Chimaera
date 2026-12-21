import { memo, type ReactEventHandler } from "react";
import { useTranslation } from "react-i18next";
import { Download, EllipsisVertical, Play } from "lucide-react";
import type { LibraryGame } from "@types";
import { ConfirmationModal, useGameActions } from "@renderer/components";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { useAppSelector, useDate, useGameCard } from "@renderer/hooks";
import { getDisplayedPlayTimeInMilliseconds, iconImage } from "@shared";
import { resolveImageSource } from "./library-game-card";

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
  game: LibraryGame;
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
  const { t: tDetails } = useTranslation("game_details");
  const { formatDistance } = useDate();
  const {
    formatPlayTime,
    handleCardClick,
    handleContextMenuClick,
    handleMenuButtonClick,
  } = useGameCard(game, onContextMenu);
  const {
    canPlay,
    isGameRunning,
    rpcs3ConfirmPending,
    handlePlayGame,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);
  const lastPacket = useAppSelector((state) => state.download.lastPacket);

  const isDownloading = game.download?.status === "active";
  const progress =
    lastPacket?.gameId === game.id
      ? lastPacket.progress
      : (game.download?.progress ?? 0);
  const playTime = getDisplayedPlayTimeInMilliseconds(game);

  const status = isDownloading
    ? [`${t("downloading")}, ${Math.round(progress * 100)}%`]
    : [
        canPlay ? t("installed") : t("not_installed"),
        playTime > 0 ? formatPlayTime(playTime) : null,
        game.lastTimePlayed
          ? t("last_played_lower", {
              period: formatDistance(game.lastTimePlayed, new Date(), {
                addSuffix: true,
              }),
            })
          : null,
        game.favorite ? t("favorites") : null,
      ];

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
        size={400}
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
          <span className="library-row__title">{game.title}</span>
          <span className="library-row__status">
            {status.filter(Boolean).join(", ")}
          </span>
        </span>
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
      ) : (
        <button
          type="button"
          className={`library-row__action${canPlay ? " library-row__action--play" : ""}`}
          onClick={handlePlayGame}
          disabled={isGameRunning}
        >
          {canPlay ? (
            <Play size={18} fill="currentColor" aria-hidden="true" />
          ) : (
            <Download size={18} aria-hidden="true" />
          )}
          {isGameRunning
            ? tDetails("playing_now")
            : canPlay
              ? t("play")
              : tDetails("install")}
        </button>
      )}

      <button
        type="button"
        className="library-row__more"
        aria-label={t("context_menu_accessible_label")}
        onClick={handleMenuButtonClick}
      >
        <EllipsisVertical size={20} aria-hidden="true" />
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
    </div>
  );
});
