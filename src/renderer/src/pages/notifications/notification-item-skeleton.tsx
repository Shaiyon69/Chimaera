import Skeleton from "react-loading-skeleton";
import "./notification-item.scss";

/** Same boxes as a notification: picture, title with its time, description. */
export function NotificationItemSkeleton() {
  return (
    <div className="notification-item" style={{ pointerEvents: "none" }}>
      <span className="notification-item__dot" aria-hidden="true" />
      <div
        className="skeleton notification-item__picture"
        style={{ background: "#34363b" }}
      />
      <div className="notification-item__content">
        <span className="notification-item__heading">
          <span className="notification-item__title">
            <Skeleton width={180} />
          </span>
          <span className="notification-item__time">
            <Skeleton width={72} />
          </span>
        </span>
        <span className="notification-item__description">
          <Skeleton width="90%" />
        </span>
      </div>
    </div>
  );
}
