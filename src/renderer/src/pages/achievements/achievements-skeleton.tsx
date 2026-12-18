import Skeleton from "react-loading-skeleton";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import "./achievements.scss";

export function AchievementsSkeleton() {
  return (
    <div className="achievements-content__achievements-list" aria-busy="true">
      <section className="achievements-content__achievements-list__section">
        <Skeleton height={108} borderRadius={24} />
        <Skeleton height={36} width={280} borderRadius={18} />
        <SkeletonRows
          className="achievements__skeleton-grid"
          count={12}
          iconSize={52}
          iconRadius={14}
        />
      </section>
    </div>
  );
}
