import cn from "classnames";

import "./skeleton-rows.scss";

interface SkeletonRowsProps {
  /** Read out while loading. Leave out when a parent already announces it. */
  label?: string;
  count?: number;
  iconSize?: number;
  iconRadius?: number | string;
  className?: string;
}

/** Placeholder for a list of "icon, title, detail" rows. */
export function SkeletonRows({
  label,
  count = 8,
  iconSize = 40,
  iconRadius = 8,
  className,
}: Readonly<SkeletonRowsProps>) {
  return (
    <div
      className={cn("skeleton-rows", className)}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="skeleton-rows__row">
          <span
            className="skeleton skeleton-rows__icon"
            style={{
              width: iconSize,
              height: iconSize,
              borderRadius: iconRadius,
            }}
          />
          <span className="skeleton-rows__text">
            <span className="skeleton skeleton-rows__title" />
            <span className="skeleton skeleton-rows__detail" />
          </span>
        </div>
      ))}
    </div>
  );
}
