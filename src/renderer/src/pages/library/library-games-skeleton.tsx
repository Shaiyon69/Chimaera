import Skeleton from "react-loading-skeleton";
import cn from "classnames";
import type { ViewMode } from "./view-options";
import "./library.scss";
import "./library-games-skeleton.scss";

interface LibraryGamesSkeletonProps {
  viewMode: ViewMode;
  columns: number;
  rows: number;
  gap: number;
}

export function LibraryGamesSkeleton({
  viewMode,
  columns,
  rows,
  gap,
}: Readonly<LibraryGamesSkeletonProps>) {
  if (viewMode === "list") {
    return (
      <div aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="library-row">
            <Skeleton width={56} height={56} borderRadius="30%" />
            <div className="library-row__text library-games-skeleton__text">
              <span className="library-row__title">
                <Skeleton width={index % 2 ? "28%" : "40%"} />
              </span>
              <span className="library-row__status">
                <Skeleton width="18%" />
              </span>
            </div>
            <Skeleton width={44} height={44} borderRadius={22} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="library-games-skeleton"
      aria-hidden="true"
      style={{ gridTemplateColumns: `repeat(${columns}, 1fr)`, gap }}
    >
      {Array.from({ length: columns * rows }, (_, index) => (
        <Skeleton
          key={index}
          containerClassName="library-games-skeleton__item"
          className={cn("library-games-skeleton__card", {
            "library-games-skeleton__card--large": viewMode === "large",
          })}
        />
      ))}
    </div>
  );
}
