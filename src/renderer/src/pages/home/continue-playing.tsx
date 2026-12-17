import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Play } from "lucide-react";
import type { LibraryGame } from "@types";
import { ConfirmationModal, useGameActions } from "@renderer/components";
import { useGameCard } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { cachedImage, getDisplayedPlayTimeInMilliseconds } from "@shared";

export function ContinuePlaying({ game }: Readonly<{ game: LibraryGame }>) {
  const { t } = useTranslation("home");
  const { t: tDetails } = useTranslation("game_details");
  const navigate = useNavigate();
  const { formatPlayTime } = useGameCard(game, () => {});
  const {
    canPlay,
    isGameRunning,
    rpcs3ConfirmPending,
    handlePlayGame,
    handleConfirmRpcs3Launch,
    handleCancelRpcs3Launch,
  } = useGameActions(game);

  const hero = cachedImage(game.customHeroImageUrl ?? game.libraryHeroImageUrl);
  const logo = cachedImage(game.customLogoImageUrl ?? game.logoImageUrl);
  const playTime = getDisplayedPlayTimeInMilliseconds(game);

  return (
    <section className="home__continue" aria-label={t("continue_playing")}>
      {hero && <img src={hero} alt="" className="home__continue-art" />}

      <div className="home__continue-body">
        <span className="home__eyebrow">{t("continue_playing")}</span>

        <button
          type="button"
          className="home__continue-title"
          onClick={() => navigate(buildGameDetailsPath(game))}
        >
          {logo ? <img src={logo} alt={game.title} /> : game.title}
        </button>

        <div className="home__continue-actions">
          <button
            type="button"
            className="home__play"
            onClick={handlePlayGame}
            disabled={isGameRunning}
          >
            <Play size={18} aria-hidden="true" />
            {isGameRunning
              ? t("playing_now")
              : canPlay
                ? tDetails("play")
                : tDetails("download")}
          </button>

          {playTime > 0 && (
            <span className="home__chip">
              {t("time_played", { time: formatPlayTime(playTime) })}
            </span>
          )}
        </div>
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
