import { useContext } from "react";
import { useTranslation } from "react-i18next";
import Skeleton from "react-loading-skeleton";
import { PencilIcon } from "@primer/octicons-react";
import { getDisplayedPlayTimeInMilliseconds, iconImage } from "@shared";
import { gameDetailsContext } from "@renderer/context";
import { useDate, useFormat } from "@renderer/hooks";
import { MAX_MINUTES_TO_SHOW_IN_PLAYTIME } from "@renderer/constants";
import { OwnedTag } from "@renderer/components/price-tag/price-tag";
import { DescriptionHeader } from "../description-header/description-header";
import { DescriptionHeaderSkeleton } from "../description-header/description-header-skeleton";
import { HeroPanel } from "./hero-panel";

interface GameHeroCardProps {
  iconUrl: string;
  heroImage: string;
  coverImage: string;
  /** Classics chips and the bookmark, shown in the card when the game has them. */
  extras?: React.ReactNode;
  onEdit: () => void;
}

// Orion game page: badge, title, facts, a stats row, then the play actions.
export function GameHeroCard({
  iconUrl,
  heroImage,
  coverImage,
  extras,
  onEdit,
}: Readonly<GameHeroCardProps>) {
  const { t } = useTranslation("game_details");
  const { game, gameTitle, isLoading, shop, shopDetails, stats } =
    useContext(gameDetailsContext);
  const { formatDistance } = useDate();
  const { numberFormatter } = useFormat();

  const title = game?.title ?? shopDetails?.name ?? gameTitle ?? "";

  const playTime = game ? getDisplayedPlayTimeInMilliseconds(game) : 0;
  const minutes = playTime / 60_000;
  const played =
    playTime <= 0
      ? null
      : minutes < MAX_MINUTES_TO_SHOW_IN_PLAYTIME
        ? t("minutes_short", { amount: minutes.toFixed(0) })
        : t("hours_short", { amount: numberFormatter.format(minutes / 60) });

  const trophies = game?.achievementCount
    ? `${game.unlockedAchievementCount ?? 0}/${game.achievementCount}`
    : null;

  const lastPlayed = game?.lastTimePlayed
    ? formatDistance(game.lastTimePlayed, new Date(), { addSuffix: true })
    : null;

  const facts = [
    {
      label: t("playtime_label"),
      value: played,
      title: game?.hasManuallyUpdatedPlaytime
        ? t("manual_playtime_tooltip")
        : undefined,
    },
    { label: t("achievements"), value: trophies },
    { label: t("last_played_label"), value: lastPlayed },
    {
      label: t("player_count"),
      value:
        typeof stats?.playerCount === "number"
          ? numberFormatter.format(stats.playerCount)
          : // Keeps the row's place, so the page below does not jump when it arrives.
            stats === null && shop !== "custom" && <Skeleton width={64} />,
    },
  ].filter((fact) => fact.value);

  return (
    <section
      className={`game-hero-card${heroImage ? " game-hero-card--art" : ""}`}
    >
      {heroImage && (
        <>
          <img
            className="game-hero-card__art"
            // Hero art is about 3:1, so this keeps it sharp across a full-width window.
            src={iconImage(heroImage, Math.ceil(window.screen.width / 3))}
            alt=""
          />
          <div className="game-hero-card__art-spacer" aria-hidden="true" />
        </>
      )}
      <div className="game-hero-card__head">
        {coverImage ? (
          <img
            className="game-hero-card__cover"
            src={iconImage(coverImage, 150)}
            alt=""
          />
        ) : (
          <span className="game-hero-card__badge" aria-hidden="true">
            {iconUrl ? (
              <img src={iconImage(iconUrl, 112)} alt="" />
            ) : (
              title.trim().charAt(0).toUpperCase()
            )}
          </span>
        )}
        <div className="game-hero-card__name">
          <div className="owned-row">
            <h1 className="game-hero-card__title">{title}</h1>
            {game?.hasActiveSteamImport && <OwnedTag />}
          </div>
          {isLoading && !shopDetails ? (
            <DescriptionHeaderSkeleton />
          ) : (
            <DescriptionHeader />
          )}
          {extras}
        </div>
        {game && (
          <button
            type="button"
            className="game-hero-card__edit"
            onClick={onEdit}
            title={t("edit_game_modal_button")}
            aria-label={t("edit_game_modal_button")}
          >
            <PencilIcon size={16} />
          </button>
        )}
      </div>

      {facts.length > 0 && (
        <dl className="game-hero-card__stats">
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="game-hero-card__stat"
              title={fact.title}
            >
              <dt>{fact.label}</dt>
              <dd>
                {fact.value}
                {fact.title && "*"}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <HeroPanel />
    </section>
  );
}
