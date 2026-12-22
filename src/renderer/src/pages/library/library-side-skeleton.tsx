import Skeleton from "react-loading-skeleton";
import { useTranslation } from "react-i18next";
import "./library.scss";

/** Same boxes as LibraryContinueCard above LibraryRecentGames. */
export function LibrarySideSkeleton() {
  const { t } = useTranslation("library");

  return (
    <div className="library__side" aria-hidden="true">
      <div className="library-continue" style={{ background: "var(--bg-2)" }}>
        <span className="library-continue__eyebrow">
          {t("continue_playing")}
        </span>
        <div className="skeleton library-continue__art" />
        <div className="library-continue__head">
          <Skeleton width={56} height={56} borderRadius="30%" />
          <div className="library-continue__name">
            <span className="library-continue__title">
              <Skeleton width={130} />
            </span>
            <span className="library-continue__sub">
              <Skeleton width={170} />
            </span>
          </div>
        </div>
        <div className="library-continue__stats">
          {["trophies", "played", "status"].map((label) => (
            <div key={label} className="library-continue__stat">
              <span className="library-continue__stat-value">
                <Skeleton width={48} />
              </span>
              <span className="library-continue__stat-label">{t(label)}</span>
            </div>
          ))}
        </div>
        <div className="library-continue__actions">
          <Skeleton
            containerClassName="library-games-skeleton__text"
            height={44}
            borderRadius={22}
          />
          <Skeleton width={44} height={44} circle />
          <Skeleton width={44} height={44} circle />
        </div>
      </div>

      <div className="library-recent">
        <h2 className="library-recent__heading">{t("recently_played")}</h2>
        <ul className="library-recent__list">
          {[110, 84, 132, 96, 120, 90].map((width) => (
            <li key={width}>
              <div className="library-recent__item">
                <Skeleton width={40} height={40} borderRadius="30%" />
                <span className="library-recent__text">
                  <span className="library-recent__title">
                    <Skeleton width={width} />
                  </span>
                  <span className="library-recent__sub">
                    <Skeleton width={72} />
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
