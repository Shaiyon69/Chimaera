import { useContext } from "react";
import { useTranslation } from "react-i18next";
import Skeleton from "react-loading-skeleton";
import { DescriptionHeaderSkeleton } from "./description-header/description-header-skeleton";
import { gameDetailsContext } from "@renderer/context";
import { useMobileLayout } from "@renderer/device";
import { ControllerSupportSection } from "./sidebar/controller-support-section";
import { HowLongToBeatSection } from "./sidebar/how-long-to-beat-section";
import { ProtonDBSection } from "./sidebar/protondb-section";
import { RequirementsSkeleton } from "./sidebar/requirements-skeleton";

const LAST_LINE = 6;

/** The description's paragraphs; also shown on the loaded page until Steam answers. */
export function DescriptionSkeleton() {
  return (
    <div className="game-details__description" aria-hidden="true">
      {Array.from({ length: LAST_LINE + 1 }, (_, index) => (
        <Skeleton key={index} width={index === LAST_LINE ? "60%" : "100%"} />
      ))}
    </div>
  );
}

/** Same boxes as GameHeroCard, the gallery, the description and the sidebar sections. */
export function GameDetailsSkeleton() {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("game_details");
  const { shop } = useContext(gameDetailsContext);

  return (
    <div className="game-details__wrapper" aria-busy="true">
      <section className="game-details__container">
        <div className="game-details__description-container">
          <div className="game-details__description-content">
            <div className="game-hero-card game-hero-card--art">
              <div className="skeleton game-hero-card__art" />
              <div className="game-hero-card__art-spacer" />
              <div className="game-hero-card__head">
                <div
                  className="skeleton game-hero-card__cover"
                  style={{ aspectRatio: "2 / 3" }}
                />
                <div className="game-hero-card__name">
                  <div className="game-hero-card__title">
                    <Skeleton width="55%" />
                  </div>
                  <DescriptionHeaderSkeleton />
                </div>
              </div>
              <div className="game-hero-card__stats">
                {[0, 1, 2].map((index) => (
                  <dl key={index} className="game-hero-card__stat">
                    <dt>
                      <Skeleton width={88} />
                    </dt>
                    <dd>
                      <Skeleton width={64} />
                    </dd>
                  </dl>
                ))}
              </div>
              <div className="hero-panel">
                <Skeleton height={16} width={180} />
                <Skeleton
                  height={48}
                  width={mobileLayout ? "100%" : 148}
                  borderRadius={24}
                />
              </div>
            </div>

            <section className="game-details__section">
              <h2 className="game-details__description-title">{t("media")}</h2>
              <div className="gallery-slider__container">
                <div className="gallery-slider__viewport">
                  <div className="skeleton" style={{ height: "100%" }} />
                </div>
              </div>
            </section>

            <section className="game-details__section">
              <h2 className="game-details__description-title">
                {t("about_this_game")}
              </h2>
              <DescriptionSkeleton />
            </section>
          </div>

          <aside className="content-sidebar">
            {shop === "steam" && (
              <ProtonDBSection protonDBData={null} isLoading objectId="" />
            )}
            <HowLongToBeatSection howLongToBeatData={null} isLoading />
            <ControllerSupportSection />
            {shop !== "launchbox" && <RequirementsSkeleton />}
          </aside>
        </div>
      </section>
    </div>
  );
}
