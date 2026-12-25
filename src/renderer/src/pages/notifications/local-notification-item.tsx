import { useCallback } from "react";
import {
  XIcon,
  DownloadIcon,
  PackageIcon,
  SyncIcon,
  TrophyIcon,
  TagIcon,
} from "@primer/octicons-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { useDate } from "@renderer/hooks";
import { tintFor } from "../library/library-game-row";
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
        // Nobody's photo to show: their letter, as in the chat list.
        return (
          <span className="notification-item__letter">
            {notification.title.trim().charAt(0).toUpperCase()}
          </span>
        );
      default:
        return <DownloadIcon size={24} />;
    }
  };

  const [letterFill, letterColor] =
    notification.type === "MESSAGE_RECEIVED" && !notification.pictureUrl
      ? tintFor(notification.title)
      : [];

  return (
    <div
      data-art-tint
      style={{ "--art-accent": letterFill } as React.CSSProperties}
      className={cn("notification-item", {
        "notification-item--unread": !notification.isRead,
      })}
    >
      {/* Covers the card: a button cannot hold the dismiss button. */}
      <button
        type="button"
        className="notification-item__open"
        aria-label={`${notification.title}. ${notification.description}`}
        onClick={handleClick}
      />
      {notification.pictureUrl && (
        <img
          className="notification-item__backdrop"
          src={notification.pictureUrl}
          alt=""
          loading="lazy"
          decoding="async"
        />
      )}
      <span className="notification-item__dot" aria-hidden="true" />
      <div
        className={`notification-item__picture notification-item__picture--${notification.type.toLowerCase()}`}
        style={{ background: letterFill, color: letterColor }}
      >
        {notification.pictureUrl ? (
          <img
            src={notification.pictureUrl}
            alt=""
            loading="lazy"
            onLoad={tintFromArt}
          />
        ) : (
          getIcon()
        )}
      </div>

      <div className="notification-item__content">
        <span className="notification-item__heading">
          <span className="notification-item__title">{notification.title}</span>
          <span className="notification-item__time">
            {formatDistance(new Date(notification.createdAt), new Date(), {
              addSuffix: true,
            })}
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
        aria-label={`${t("dismiss")}: ${notification.title}`}
      >
        <XIcon size={16} />
      </button>
    </div>
  );
}
