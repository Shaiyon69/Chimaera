import Skeleton from "react-loading-skeleton";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";

const SIDEBAR_TITLE_WIDTHS = [96, 136, 80];

/** Same boxes as GameHeroCard, the gallery, the description and the sidebar cards. */
export function GameDetailsSkeleton() {
  return (
    <div className="game-details__wrapper" aria-busy="true">
      <section className="game-details__container">
        <div className="game-details__description-container">
          <div className="game-details__description-content">
            <div className="game-hero-card">
              <div className="skeleton game-hero-card__art" />
              <div className="game-hero-card__art-spacer" />
              <div className="game-hero-card__head">
                <Skeleton width={150} height={225} borderRadius={14} />
                <div
                  className="game-hero-card__name"
                  style={{ alignSelf: "flex-end" }}
                >
                  <Skeleton height={44} width="55%" borderRadius={14} />
                  <Skeleton height={16} width="35%" />
                </div>
              </div>
              <div className="hero-panel">
                <Skeleton height={16} width={180} />
                <Skeleton height={48} width={148} borderRadius={24} />
              </div>
            </div>

            <section className="game-details__section">
              <Skeleton height={24} width={96} />
              <div className="gallery-slider__container">
                <div className="gallery-slider__viewport">
                  <div className="skeleton" style={{ height: "100%" }} />
                </div>
              </div>
            </section>

            <section className="game-details__section">
              <Skeleton height={24} width={180} />
              <Skeleton count={6} height={16} style={{ marginBottom: 8 }} />
              <Skeleton height={16} width="60%" />
            </section>
          </div>

          <aside className="content-sidebar">
            {SIDEBAR_TITLE_WIDTHS.map((width) => (
              <div key={width} className="sidebar-section">
                <div className="sidebar-section__header">
                  <Skeleton height={18} width={width} />
                  <SkeletonRows count={3} iconSize={44} iconRadius={12} />
                </div>
              </div>
            ))}
          </aside>
        </div>
      </section>
    </div>
  );
}
