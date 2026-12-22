import Skeleton from "react-loading-skeleton";
import { useTranslation } from "react-i18next";
import "./stats.scss";

// Uneven heights and widths read as a chart and a ranking, not as a table.
const BARS = [35, 60, 20, 80, 45, 100, 55];
const GAMES = [100, 72, 55, 40, 28];

/** Same boxes as the week view, which is the one the page opens on. */
export function StatsSkeleton() {
  const { t } = useTranslation("stats");

  return (
    <section className="stats" aria-busy="true">
      <div className="stats__toolbar">
        <Skeleton width={228} height={42} borderRadius={12} />
        <div className="stats__period">
          <h2>
            <Skeleton width={190} />
          </h2>
        </div>
      </div>

      <div className="stats__panel">
        <div className="stats__chart-head">
          <h3>{t("by_day")}</h3>
          <Skeleton width={90} />
        </div>
        <ol className="stats__chart" aria-hidden="true">
          {BARS.map((height) => (
            <li key={height} className="stats__column">
              <span className="stats__plot">
                <span
                  className="skeleton stats__bar"
                  style={{ height: `${height}%`, background: "#34363b" }}
                />
              </span>
              <span className="stats__column-label">
                <Skeleton width={24} />
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="stats__columns">
        <div className="stats__panel">
          <h3>{t("top_games")}</h3>
          <ol className="stats__games" aria-hidden="true">
            {GAMES.map((width) => (
              <li key={width}>
                <div className="stats__game">
                  <span className="stats__game-title">
                    <Skeleton width={140} />
                  </span>
                  <span className="stats__game-time">
                    <Skeleton width={56} />
                  </span>
                  <span
                    className="skeleton stats__game-track"
                    style={{ width: `${width}%` }}
                  />
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="stats__panel">
          <h3>{t("summary")}</h3>
          <dl className="stats__facts" aria-hidden="true">
            {[60, 92, 84, 110, 104, 98].map((width) => (
              <div key={width} className="stats__fact">
                <dt>
                  <Skeleton width={width} />
                </dt>
                <dd>
                  <Skeleton width={64} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}
