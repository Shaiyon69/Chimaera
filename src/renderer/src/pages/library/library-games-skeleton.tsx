import Skeleton from "react-loading-skeleton";
import cn from "classnames";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import type { ViewMode } from "./view-options";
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
    return <SkeletonRows count={rows} iconSize={56} iconRadius={14} />;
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
