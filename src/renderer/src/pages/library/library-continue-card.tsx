import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { EllipsisVertical, Play, Puzzle } from "lucide-react";
import type { LibraryGame } from "@types";
import { ConfirmationModal, useGameActions } from "@renderer/components";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { useDate, useGameCard } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { getDisplayedPlayTimeInMilliseconds } from "@shared";
import { GameBadge, tintFor } from "./library-game-row";

interface LibraryContinueCardProps {
  game: LibraryGame;
  onContextMenu: (
    game: LibraryGame,
    position: { x: number; y: number }
  ) => void;
}

// Orion Library: the last played game, big, beside the list.
export function LibraryContinueCard({
  game,
  onContextMenu,
}: Readonly<LibraryContinueCardProps>) {
  const { t } = useTranslation("library");
  const { t: tDetails } = useTranslation("game_details");
  const navigate = useNavigate();
  const { formatDistance } = useDate();
  const { formatPlayTime, handleMenuButtonClick } = useGameCard(
    game,
    onContextMenu
  );
  const {
    canPlay,
    isGameRunning,
    rpcs3ConfirmPending,
    handlePlayGame,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);

  const [fill, ink] = tintFor(game.title ?? "");
  const playTime = getDisplayedPlayTimeInMilliseconds(game);
  const lastPlayed = game.lastTimePlayed
    ? tDetails("last_time_played", {
        period: formatDistance(game.lastTimePlayed, new Date(), {
          addSuffix: true,
        }),
      })
    : t("never_played");

  const stats = [
    {
      value:
        game.achievementCount && game.achievementCount > 0
          ? `${game.unlockedAchievementCount ?? 0}/${game.achievementCount}`
          : "–",
      label: t("trophies"),
    },
    {
      value: playTime > 0 ? formatPlayTime(playTime, true) : "–",
      label: t("played"),
    },
    {
      value: canPlay ? t("installed") : t("not_installed"),
      label: t("status"),
    },
  ];

  return (
    <section
      className="library-continue"
      data-art-tint
      aria-label={t("continue_playing")}
      style={{
        background: `linear-gradient(160deg, color-mix(in srgb, var(--art-accent, ${fill}) 26%, var(--bg-2)), var(--bg-2) 80%)`,
      }}
    >
      <span className="library-continue__eyebrow">{t("continue_playing")}</span>

      <button
        type="button"
        className="library-continue__art"
        style={{ background: ink }}
        onClick={() => navigate(buildGameDetailsPath(game))}
        aria-label={game.title}
      >
        <GameArt
          sources={[
            game.customHeroImageUrl,
            game.libraryHeroImageUrl,
            game.customCoverImageUrl,
            game.libraryImageUrl,
            game.coverImageUrl,
          ]}
          size={240}
          onLoad={tintFromArt}
        />
      </button>

      <div className="library-continue__head">
        <GameBadge game={game} />
        <div className="library-continue__name">
          <span
            className="library-continue__title"
            style={{ color: `var(--art-accent, ${fill})` }}
          >
            {game.title}
          </span>
          <span className="library-continue__sub">{lastPlayed}</span>
        </div>
      </div>

      <div className="library-continue__stats">
        {stats.map((stat) => (
          <div key={stat.label} className="library-continue__stat">
            <span className="library-continue__stat-value">{stat.value}</span>
            <span className="library-continue__stat-label">{stat.label}</span>
          </div>
        ))}
      </div>

      <div className="library-continue__actions">
        <button
          type="button"
          className="library-continue__play"
          onClick={handlePlayGame}
          disabled={isGameRunning}
        >
          <Play size={18} fill="currentColor" aria-hidden="true" />
          {isGameRunning
            ? tDetails("playing_now")
            : canPlay
              ? t("play")
              : tDetails("install")}
        </button>
        <button
          type="button"
          className="library-continue__round"
          aria-label={t("manage_mods")}
          title={t("manage_mods")}
          onClick={() => navigate("/mods")}
        >
          <Puzzle size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="library-continue__round"
          aria-label={t("context_menu_accessible_label")}
          onClick={handleMenuButtonClick}
        >
          <EllipsisVertical size={20} aria-hidden="true" />
        </button>
      </div>

      <ConfirmationModal
        visible={rpcs3ConfirmPending !== null}
        title={tDetails("rpcs3_already_running_title")}
        descriptionText={tDetails("rpcs3_already_running_description")}
        confirmButtonLabel={tDetails("rpcs3_already_running_confirm")}
        cancelButtonLabel={tDetails("cancel")}
        onClose={handleCancelRpcs3Launch}
        onConfirm={handleConfirmRpcs3Launch}
      />
    </section>
  );
}
