import { useCallback } from "react";
import {
  XIcon,
  CommentIcon,
  DownloadIcon,
  PackageIcon,
  SyncIcon,
  TrophyIcon,
  TagIcon,
} from "@primer/octicons-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useDate } from "@renderer/hooks";
import cn from "classnames";

import type { LocalNotification } from "@types";
import "./notification-item.scss";

interface LocalNotificationItemProps {
  notification: LocalNotification;
  onDismiss: (id: string) => void;
  onMarkAsRead: (id: string) => void;
}

export function LocalNotificationItem({
  notification,
  onDismiss,
  onMarkAsRead,
}: Readonly<LocalNotificationItemProps>) {
  const { t } = useTranslation("notifications_page");
  const { formatDistance } = useDate();
  const navigate = useNavigate();

  const handleClick = useCallback(() => {
    if (!notification.isRead) {
      onMarkAsRead(notification.id);
    }

    if (notification.url?.startsWith("https://")) {
      window.electron.openExternal(notification.url);
    } else if (notification.url) {
      navigate(notification.url);
    }
  }, [notification, onMarkAsRead, navigate]);

  const handleDismiss = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onDismiss(notification.id);
    },
    [notification.id, onDismiss]
  );

  const getIcon = () => {
    switch (notification.type) {
      case "DOWNLOAD_COMPLETE":
        return <DownloadIcon size={24} />;
      case "EXTRACTION_COMPLETE":
        return <PackageIcon size={24} />;
      case "UPDATE_AVAILABLE":
        return <SyncIcon size={24} />;
      case "ACHIEVEMENT_UNLOCKED":
        return <TrophyIcon size={24} />;
      case "SCAN_GAMES_COMPLETE":
        return <SyncIcon size={24} />;
      case "GAME_DISCOUNTED":
        return <TagIcon size={24} />;
      case "MESSAGE_RECEIVED":
        return <CommentIcon size={24} />;
      default:
        return <DownloadIcon size={24} />;
    }
  };

  return (
    <button
      type="button"
      className={cn("notification-item", {
        "notification-item--unread": !notification.isRead,
      })}
      onClick={handleClick}
    >
      <span className="notification-item__dot" aria-hidden="true" />
      <div
        className={`notification-item__picture notification-item__picture--${notification.type.toLowerCase()}`}
      >
        {notification.pictureUrl ? (
          <img src={notification.pictureUrl} alt="" />
        ) : (
          getIcon()
        )}
      </div>

      <div className="notification-item__content">
        <span className="notification-item__heading">
          <span className="notification-item__title">{notification.title}</span>
          <span className="notification-item__time">
            {formatDistance(new Date(notification.createdAt), new Date())}
          </span>
        </span>
        <span className="notification-item__description">
          {notification.description}
        </span>
      </div>

      <button
        type="button"
        className="notification-item__dismiss"
        onClick={handleDismiss}
        title={t("dismiss")}
      >
        <XIcon size={16} />
      </button>
    </button>
  );
}
