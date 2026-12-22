import Skeleton from "react-loading-skeleton";
import "./achievements.scss";
import "./achievements-content.scss";

/** Same boxes as the page header, the filter row and AchievementList. */
export function AchievementsSkeleton() {
  return (
    <div className="achievements-content__achievements-list" aria-busy="true">
      <section className="achievements-content__achievements-list__section">
        <div className="achievements-hero">
          <Skeleton width={64} height={64} borderRadius="30%" />
          <div className="achievements-hero__main">
            <div className="achievements-hero__title">
              <Skeleton width="35%" />
            </div>
            <div className="skeleton achievements-hero__track" />
          </div>
          <div className="achievements-hero__stat">
            <span className="achievements-hero__percent">
              <Skeleton width={84} />
            </span>
            <span className="achievements-hero__left">
              <Skeleton width={96} />
            </span>
          </div>
        </div>

        <div className="achievements-filters">
          {[72, 116, 100].map((width) => (
            <Skeleton key={width} width={width} height={36} borderRadius={12} />
          ))}
          <div className="achievements-filters__tools">
            <Skeleton width={220} height={36} borderRadius={12} />
            <Skeleton width={120} height={36} borderRadius={12} />
          </div>
        </div>

        <ul className="achievements__list">
          {Array.from({ length: 12 }, (_, index) => (
            <li key={index} className="achievements__item" data-entered="seen">
              <div className="skeleton achievements__item-image" />
              <div className="achievements__item-content">
                <h4 className="achievements__item-title">
                  <Skeleton width={index % 2 ? 110 : 150} />
                </h4>
                <p>
                  <Skeleton width={180} />
                </p>
                <span className="achievements__item-status">
                  <Skeleton width={72} />
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
