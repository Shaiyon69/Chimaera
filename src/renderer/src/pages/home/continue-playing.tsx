import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import cn from "classnames";
import { Download, MonitorOff, Play } from "lucide-react";
import type { LibraryGame } from "@types";
import { ConfirmationModal, useGameActions } from "@renderer/components";
import { useGameCard } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import { LogoArt } from "@renderer/components/game-art/logo-art";
import { getDisplayedPlayTimeInMilliseconds } from "@shared";
import { usePcAction, usePcRemote } from "../library/use-pc-action";
import { ContinueAchievements } from "./continue-achievements";

/** The phone's button: the game starts, or Steam installs it, on the PC. */
function PcPlayButton({ game }: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("my_pc");
  const remote = usePcRemote();
  const action = usePcAction(game);

  if (remote?.pcs.length === 0) {
    return (
      <button
        type="button"
        className="home__play"
        onClick={remote.explainOffline}
      >
        <MonitorOff size={18} aria-hidden="true" />
        {t("offline")}
      </button>
    );
  }
  if (!action) return null;

  return (
    <button
      type="button"
      className="home__play"
      onClick={action.onClick}
      disabled={action.disabled}
    >
      <action.Icon size={18} aria-hidden="true" />
      {action.label}
    </button>
  );
}

export function ContinuePlaying({ game }: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("home");
  const { t: tDetails } = useTranslation("game_details");
  const navigate = useNavigate();
  const remote = usePcRemote();
  const { formatPlayTime } = useGameCard(game, () => {});
  const {
    canPlay,
    isGameRunning,
    rpcs3ConfirmPending,
    handlePlayGame,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);

  const heroes = [game.customHeroImageUrl, game.libraryHeroImageUrl];
  const covers = [
    game.customCoverImageUrl,
    game.coverImageUrl,
    game.libraryImageUrl,
    game.iconUrl,
  ];
  // Without wide art, the cover stands sharp in front of a blurred copy.
  const coverOnly = !heroes.some(Boolean) && covers.some(Boolean);
  const playTime = getDisplayedPlayTimeInMilliseconds(game);

  return (
    <section
      className={cn("home__continue", {
        "home__continue--wide": heroes.some(Boolean),
        "home__continue--cover": coverOnly,
      })}
      aria-label={t("continue_playing")}
      data-art-tint
    >
      <GameArt
        sources={[...heroes, ...covers]}
        size={500}
        onLoad={tintFromArt}
        className={cn("home__continue-art", {
          "home__continue-art--blurred": coverOnly,
        })}
        fallback={<ArtFallback title={game.title} variant="banner" />}
      />
      {coverOnly && (
        <GameArt sources={covers} size={300} className="home__continue-cover" />
      )}

      <div className="home__continue-body">
        <span className="home__eyebrow">{t("continue_playing")}</span>

        <button
          type="button"
          className="home__continue-title"
          onClick={() => navigate(buildGameDetailsPath(game))}
        >
          <LogoArt
            sources={[game.customLogoImageUrl, game.logoImageUrl]}
            alt={game.title}
            fallback={game.title}
          />
        </button>

        <div className="home__continue-actions">
          {remote ? (
            <PcPlayButton game={game} />
          ) : (
            <button
              type="button"
              className="home__play"
              onClick={handlePlayGame}
              disabled={isGameRunning}
            >
              {canPlay || isGameRunning ? (
                <Play size={18} aria-hidden="true" />
              ) : (
                <Download size={18} aria-hidden="true" />
              )}
              {isGameRunning
                ? t("playing_now")
                : canPlay
                  ? tDetails("play")
                  : tDetails("download")}
            </button>
          )}

          {playTime > 0 && (
            <span className="home__chip">
              {t("time_played", { time: formatPlayTime(playTime) })}
            </span>
          )}
        </div>

        <ContinueAchievements game={game} />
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
