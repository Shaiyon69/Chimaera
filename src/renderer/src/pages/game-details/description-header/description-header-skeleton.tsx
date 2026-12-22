import Skeleton from "react-loading-skeleton";
import "./description-header.scss";

export function DescriptionHeaderSkeleton() {
  return (
    <div className="description-header">
      <div className="description-header__facts">
        <Skeleton width={150} />
        <Skeleton width={120} />
      </div>
      <div className="description-header__genres">
        {[72, 96, 64].map((width) => (
          <Skeleton key={width} width={width} height={25} borderRadius={999} />
        ))}
      </div>
    </div>
  );
}
