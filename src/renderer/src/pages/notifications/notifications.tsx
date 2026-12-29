import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Bell,
  BellDot,
  CheckCheck,
  MessageCircle,
  Tag,
  Trash2,
} from "lucide-react";
import { Tooltip } from "react-tooltip";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { useAppDispatch, useToast } from "@renderer/hooks";
import { setHeaderTitle } from "@renderer/features";
import Skeleton from "react-loading-skeleton";
import { NotificationItemSkeleton } from "./notification-item-skeleton";
import { logger } from "@renderer/logger";
import { ensureArray } from "@renderer/helpers";
import { useMobileLayout } from "@renderer/device";

import { NotificationItem } from "./notification-item";
import { LocalNotificationItem } from "./local-notification-item";
import type {
  Notification,
  LocalNotification,
  MergedNotification,
  Badge,
  NotificationsChangedDetail,
} from "@types";
import { markRead, useUnreadChats } from "../friends/messapp/unread";
import {
  matchesFilter,
  NOTIFICATION_FILTERS,
  type NotificationFilter,
} from "./filter-core";
import "./notifications.scss";

const STAGGER_DELAY_MS = 70;
const EXIT_DURATION_MS = 250;

const FILTER_ICONS: Record<NotificationFilter, ReactNode> = {
  all: <Bell size={20} aria-hidden="true" />,
  unread: <BellDot size={20} aria-hidden="true" />,
  discounts: <Tag size={20} aria-hidden="true" />,
  messages: <MessageCircle size={20} aria-hidden="true" />,
};

export default function Notifications() {
  const mobileLayout = useMobileLayout();
  const { t, i18n } = useTranslation("notifications_page");
  const { showSuccessToast, showErrorToast } = useToast();
  const dispatch = useAppDispatch();

  useEffect(() => {
    dispatch(setHeaderTitle(t("title")));
  }, [dispatch, t]);

  const [apiNotifications, setApiNotifications] = useState<Notification[]>([]);
  const [localNotifications, setLocalNotifications] = useState<
    LocalNotification[]
  >([]);
  // Unread chats are never stored as notifications: reading the chat clears them.
  const { t: tMessapp } = useTranslation("messapp");
  const unreadChats = useUnreadChats();
  const messageNotifications = useMemo<LocalNotification[]>(
    () =>
      unreadChats.map(({ peer, name, isGroup, createdAt, picture }) => ({
        id: peer,
        type: "MESSAGE_RECEIVED",
        title: name,
        description: tMessapp(isGroup ? "new_group_message" : "new_message"),
        pictureUrl: picture ?? null,
        url: `/friends?chat=${peer}`,
        isRead: false,
        createdAt,
      })),
    [unreadChats, tMessapp]
  );
  const tooltipId = useId();
  const [badges, setBadges] = useState<Badge[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isClearing, setIsClearing] = useState(false);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const clearingTimeoutsRef = useRef<NodeJS.Timeout[]>([]);

  const fetchLocalNotifications = useCallback(async () => {
    try {
      const notifications = await window.electron.getLocalNotifications();
      setLocalNotifications(notifications);
    } catch (error) {
      logger.error("Failed to fetch local notifications", error);
    }
  }, []);

  const fetchBadges = useCallback(async () => {
    try {
      const language = i18n.language.split("-")[0];
      const params = new URLSearchParams({ locale: language });
      const badgesResponse = await window.electron.hydraApi.get<Badge[]>(
        `/badges?${params.toString()}`,
        { needsAuth: false }
      );
      setBadges(ensureArray<Badge>(badgesResponse, "/badges"));
    } catch (error) {
      logger.error("Failed to fetch badges", error);
    }
  }, [i18n.language]);

  const fetchAllNotifications = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([fetchLocalNotifications(), fetchBadges()]);
    setIsLoading(false);
    setIsInitialLoad(false);
  }, [fetchLocalNotifications, fetchBadges]);

  useEffect(() => {
    fetchAllNotifications();
  }, [fetchAllNotifications]);

  useEffect(() => {
    const unsubscribe = window.electron.onLocalNotificationCreated(
      (notification) => {
        setLocalNotifications((prev) => [notification, ...prev]);
      }
    );

    return () => unsubscribe();
  }, []);

  // Cleanup timeouts on unmount
  useEffect(() => {
    return () => {
      clearingTimeoutsRef.current.forEach(clearTimeout);
    };
  }, []);

  const mergedNotifications = useMemo<MergedNotification[]>(() => {
    const sortByDate = (a: MergedNotification, b: MergedNotification) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

    // High priority notifications (priority === 1) - keep in API order
    const highPriority: MergedNotification[] = apiNotifications
      .filter((n) => n.priority === 1)
      .map((n) => ({ ...n, source: "api" as const }));

    // Low priority: other API notifications + local notifications, merged and sorted by date
    const lowPriorityApi: MergedNotification[] = apiNotifications
      .filter((n) => n.priority !== 1)
      .map((n) => ({ ...n, source: "api" as const }));

    const localWithSource: MergedNotification[] = [
      ...localNotifications,
      ...messageNotifications,
    ].map((n) => ({ ...n, source: "local" as const }));

    const lowPriority = [...lowPriorityApi, ...localWithSource].sort(
      sortByDate
    );

    return [...highPriority, ...lowPriority];
  }, [apiNotifications, localNotifications, messageNotifications]);

  const displayedNotifications = useMemo(
    () => mergedNotifications.filter((n) => matchesFilter(n, filter)),
    [mergedNotifications, filter]
  );

  const notifyCountChange = useCallback(
    (detail?: NotificationsChangedDetail) => {
      window.dispatchEvent(new CustomEvent("notificationsChanged", { detail }));
    },
    []
  );

  const handleMarkAsRead = useCallback(
    async (id: string, source: "api" | "local") => {
      try {
        if (source === "api") {
          const wasUnread = apiNotifications.some(
            (n) => n.id === id && !n.isRead
          );
          await window.electron.hydraApi.patch(
            `/profile/notifications/${id}/read`,
            {
              data: { id },
              needsAuth: true,
            }
          );
          setApiNotifications((prev) =>
            prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
          );
          notifyCountChange(wasUnread ? { apiUnreadDelta: -1 } : undefined);
        } else {
          await window.electron.markLocalNotificationRead(id);
          setLocalNotifications((prev) =>
            prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
          );
          notifyCountChange();
        }
      } catch (error) {
        logger.error("Failed to mark notification as read", error);
      }
    },
    [apiNotifications, notifyCountChange]
  );

  const handleMarkAllAsRead = useCallback(async () => {
    try {
      // Only what the current filter shows.
      const ids = new Set<string>();
      for (const n of displayedNotifications) {
        if (n.type === "MESSAGE_RECEIVED") markRead(n.id);
        else if (n.source === "local" && !n.isRead) ids.add(n.id);
      }
      await Promise.all(
        [...ids].map((id) => window.electron.markLocalNotificationRead(id))
      );
      setLocalNotifications((prev) =>
        prev.map((n) => (ids.has(n.id) ? { ...n, isRead: true } : n))
      );

      notifyCountChange();
      showSuccessToast(t("marked_all_as_read"));
    } catch (error) {
      logger.error("Failed to mark all as read", error);
      showErrorToast(t("failed_to_mark_as_read"));
    }
  }, [
    displayedNotifications,
    showSuccessToast,
    showErrorToast,
    t,
    notifyCountChange,
  ]);

  const handleDismiss = useCallback(
    async (id: string, source: "api" | "local") => {
      try {
        if (source === "api") {
          const wasUnread = apiNotifications.some(
            (n) => n.id === id && !n.isRead
          );
          await window.electron.hydraApi.delete(
            `/profile/notifications/${id}`,
            { needsAuth: true }
          );
          setApiNotifications((prev) => prev.filter((n) => n.id !== id));
          notifyCountChange(wasUnread ? { apiUnreadDelta: -1 } : undefined);
        } else {
          await window.electron.deleteLocalNotification(id);
          setLocalNotifications((prev) => prev.filter((n) => n.id !== id));
          notifyCountChange();
        }
      } catch (error) {
        logger.error("Failed to dismiss notification", error);
        showErrorToast(t("failed_to_dismiss"));
      }
    },
    [apiNotifications, showErrorToast, t, notifyCountChange]
  );

  const removeNotificationFromState = useCallback(
    (notification: MergedNotification) => {
      if (notification.type === "MESSAGE_RECEIVED") {
        markRead(notification.id);
      } else if (notification.source === "api") {
        setApiNotifications((prev) =>
          prev.filter((n) => n.id !== notification.id)
        );
      } else {
        setLocalNotifications((prev) =>
          prev.filter((n) => n.id !== notification.id)
        );
      }
    },
    []
  );

  const removeNotificationWithDelay = useCallback(
    (notification: MergedNotification, delayMs: number): Promise<void> => {
      return new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          removeNotificationFromState(notification);
          resolve();
        }, delayMs);

        clearingTimeoutsRef.current.push(timeout);
      });
    },
    [removeNotificationFromState]
  );

  const handleClearAll = useCallback(async () => {
    if (isClearing) return;

    try {
      setIsClearing(true);

      // Clear any existing timeouts
      clearingTimeoutsRef.current.forEach(clearTimeout);
      clearingTimeoutsRef.current = [];

      // Snapshot current notifications for staggered removal
      const notificationsToRemove = [...displayedNotifications];
      const totalNotifications = notificationsToRemove.length;

      if (totalNotifications === 0) {
        setIsClearing(false);
        return;
      }

      // Remove items one by one with staggered delays for visual effect
      const removalPromises = notificationsToRemove.map((notification, index) =>
        removeNotificationWithDelay(notification, index * STAGGER_DELAY_MS)
      );

      // Wait for all items to be removed from state
      await Promise.all(removalPromises);

      // Wait for the last exit animation to complete
      await new Promise((resolve) => setTimeout(resolve, EXIT_DURATION_MS));

      // Perform actual backend deletions (state is already cleared by staggered removal)
      // Only what the filter showed, so clearing one filter keeps the rest.
      await Promise.all(
        notificationsToRemove
          .filter((n) => n.source === "local" && n.type !== "MESSAGE_RECEIVED")
          .map((n) => window.electron.deleteLocalNotification(n.id))
      );
      notifyCountChange();
      showSuccessToast(t("cleared_all"));
    } catch (error) {
      logger.error("Failed to clear all notifications", error);
      showErrorToast(t("failed_to_clear"));
    } finally {
      setIsClearing(false);
      clearingTimeoutsRef.current = [];
    }
  }, [
    displayedNotifications,
    isClearing,
    removeNotificationWithDelay,
    showSuccessToast,
    showErrorToast,
    t,
    notifyCountChange,
  ]);

  const handleFilterChange = useCallback(
    (newFilter: NotificationFilter) => {
      if (newFilter !== filter) setFilter(newFilter);
    },
    [filter]
  );

  const renderNotification = (notification: MergedNotification) => {
    const key =
      notification.source === "local"
        ? `local-${notification.id}`
        : `api-${notification.id}`;

    return (
      <motion.div
        key={key}
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{
          opacity: 0,
          x: 80,
          transition: { duration: EXIT_DURATION_MS / 1000 },
        }}
        transition={{ duration: 0.2 }}
      >
        {notification.source === "local" ? (
          <LocalNotificationItem
            notification={notification}
            onDismiss={(id) =>
              notification.type === "MESSAGE_RECEIVED"
                ? markRead(id)
                : handleDismiss(id, "local")
            }
            onMarkAsRead={(id) =>
              notification.type === "MESSAGE_RECEIVED"
                ? markRead(id)
                : handleMarkAsRead(id, "local")
            }
          />
        ) : (
          <NotificationItem
            notification={notification}
            badges={badges}
            onDismiss={(id) => handleDismiss(id, "api")}
            onMarkAsRead={(id) => handleMarkAsRead(id, "api")}
          />
        )}
      </motion.div>
    );
  };

  const renderFilterTabs = () => (
    <div className="notifications__filter-tabs" role="group">
      {NOTIFICATION_FILTERS.map((value) => {
        const label = t(`filter_${value}`);
        // "All" would only repeat the unread filter's number.
        const unreadCount =
          value === "all"
            ? 0
            : mergedNotifications.filter(
                (n) => !n.isRead && matchesFilter(n, value)
              ).length;

        return (
          <button
            key={value}
            type="button"
            className={`notifications__tab ${filter === value ? "notifications__tab--active" : ""}`}
            aria-pressed={filter === value}
            aria-label={unreadCount > 0 ? `${label} (${unreadCount})` : label}
            data-tooltip-id={tooltipId}
            data-tooltip-content={label}
            onClick={() => handleFilterChange(value)}
          >
            {FILTER_ICONS[value]}
            {unreadCount > 0 && (
              <span className="notifications__tab-badge">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  // Board groups the list by day: today, yesterday, then everything older.
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const startOfYesterday = new Date(startOfToday).setDate(
    new Date(startOfToday).getDate() - 1
  );
  const groups = [
    {
      key: "today",
      label: t("today"),
      items: displayedNotifications.filter(
        (n) => new Date(n.createdAt).getTime() >= startOfToday
      ),
    },
    {
      key: "yesterday",
      label: t("yesterday"),
      items: displayedNotifications.filter((n) => {
        const time = new Date(n.createdAt).getTime();
        return time >= startOfYesterday && time < startOfToday;
      }),
    },
    {
      key: "earlier",
      label: t("earlier"),
      items: displayedNotifications.filter(
        (n) => new Date(n.createdAt).getTime() < startOfYesterday
      ),
    },
  ].filter((group) => group.items.length > 0);

  const hasNoNotifications = displayedNotifications.length === 0;
  const shouldDisableActions = isClearing || hasNoNotifications;

  const renderContent = () => {
    const isFirstLoad = isInitialLoad && isLoading;

    return (
      <div className="notifications">
        <div className="notifications__header">
          {renderFilterTabs()}
          <div className="notifications__actions">
            <button
              type="button"
              className="notifications__action"
              onClick={handleMarkAllAsRead}
              disabled={
                shouldDisableActions ||
                displayedNotifications.every((n) => n.isRead)
              }
              aria-label={t("mark_all_as_read")}
              data-tooltip-id={tooltipId}
              data-tooltip-content={t("mark_all_as_read")}
            >
              <CheckCheck size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="notifications__action notifications__action--quiet"
              onClick={handleClearAll}
              disabled={shouldDisableActions}
              aria-label={t("clear_all")}
              data-tooltip-id={tooltipId}
              data-tooltip-content={t("clear_all")}
            >
              <Trash2 size={20} aria-hidden="true" />
            </button>
          </div>
          {!mobileLayout && (
            <Tooltip id={tooltipId} place="bottom" style={{ zIndex: 1 }} />
          )}
        </div>

        {/* Keep AnimatePresence mounted during clearing to preserve exit animations */}
        <AnimatePresence mode="wait">
          <motion.div
            key={filter}
            className="notifications__content-wrapper"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.2 }}
          >
            {/* The filters are icons, so the chosen one is named here. */}
            {filter !== "all" && (
              <h2 className="notifications__filter-name">
                {t(`filter_${filter}`)}
              </h2>
            )}
            {isFirstLoad ? (
              <div
                className="notifications__list"
                role="status"
                aria-label={t("loading")}
              >
                <section className="notifications__group" aria-hidden="true">
                  <h2 className="notifications__group-title">
                    <Skeleton width={64} />
                  </h2>
                  {Array.from({ length: 6 }, (_, index) => (
                    <NotificationItemSkeleton key={index} />
                  ))}
                </section>
              </div>
            ) : hasNoNotifications && !isClearing ? (
              <div className="notifications__empty">
                <div className="notifications__icon-container">
                  <Bell size={24} aria-hidden="true" />
                </div>
                <h2>{t("empty_title")}</h2>
                <p>
                  {filter === "all"
                    ? t("empty_description")
                    : t("empty_filter_description")}
                </p>
              </div>
            ) : (
              <div className="notifications__list">
                {groups.map((group) => (
                  <section key={group.key} className="notifications__group">
                    <h2 className="notifications__group-title">
                      {group.label}
                    </h2>
                    <AnimatePresence>
                      {group.items.map(renderNotification)}
                    </AnimatePresence>
                  </section>
                ))}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    );
  };

  return <>{renderContent()}</>;
}
