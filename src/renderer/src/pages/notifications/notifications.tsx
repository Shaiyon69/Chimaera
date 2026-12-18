import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BellIcon, CheckIcon } from "@primer/octicons-react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { useAppDispatch, useToast } from "@renderer/hooks";
import { setHeaderTitle } from "@renderer/features";
import Skeleton from "react-loading-skeleton";
import { logger } from "@renderer/logger";
import { ensureArray } from "@renderer/helpers";

import { NotificationItem } from "./notification-item";
import { LocalNotificationItem } from "./local-notification-item";
import type {
  Notification,
  LocalNotification,
  MergedNotification,
  Badge,
  NotificationsChangedDetail,
} from "@types";
import "./notifications.scss";

type NotificationFilter = "all" | "unread";

const STAGGER_DELAY_MS = 70;
const EXIT_DURATION_MS = 250;

export default function Notifications() {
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
  }, [fetchAllNotifications, filter]);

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

    // Filter local notifications based on current filter
    const filteredLocalNotifications =
      filter === "unread"
        ? localNotifications.filter((n) => !n.isRead)
        : localNotifications;

    const localWithSource: MergedNotification[] =
      filteredLocalNotifications.map((n) => ({
        ...n,
        source: "local" as const,
      }));

    const lowPriority = [...lowPriorityApi, ...localWithSource].sort(
      sortByDate
    );

    return [...highPriority, ...lowPriority];
  }, [apiNotifications, localNotifications, filter]);

  const displayedNotifications = useMemo(() => {
    return mergedNotifications;
  }, [mergedNotifications]);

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
      // Mark all local notifications as read
      await window.electron.markAllLocalNotificationsRead();
      setLocalNotifications((prev) =>
        prev.map((n) => ({ ...n, isRead: true }))
      );

      notifyCountChange({ resetApiUnread: true });
      showSuccessToast(t("marked_all_as_read"));
    } catch (error) {
      logger.error("Failed to mark all as read", error);
      showErrorToast(t("failed_to_mark_as_read"));
    }
  }, [showSuccessToast, showErrorToast, t, notifyCountChange]);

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
      if (notification.source === "api") {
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
      await window.electron.clearAllLocalNotifications();
      notifyCountChange({ resetApiUnread: true });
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
            onDismiss={(id) => handleDismiss(id, "local")}
            onMarkAsRead={(id) => handleMarkAsRead(id, "local")}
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

  const unreadCount = useMemo(() => {
    const apiUnread = apiNotifications.filter((n) => !n.isRead).length;
    const localUnread = localNotifications.filter((n) => !n.isRead).length;
    return apiUnread + localUnread;
  }, [apiNotifications, localNotifications]);

  const totalCount = apiNotifications.length + localNotifications.length;

  const renderFilterTabs = () => (
    <div className="notifications__filter-tabs" role="group">
      {(
        [
          ["all", t("filter_all"), totalCount],
          ["unread", t("filter_unread"), unreadCount],
        ] as const
      ).map(([value, label, count]) => (
        <button
          key={value}
          type="button"
          className={`notifications__tab ${filter === value ? "notifications__tab--active" : ""}`}
          aria-pressed={filter === value}
          onClick={() => handleFilterChange(value)}
        >
          {label}
          <span className="notifications__tab-badge">{count}</span>
        </button>
      ))}
    </div>
  );

  // Board groups the list by day: today first, then everything older.
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const groups = [
    {
      key: "today",
      label: t("today"),
      items: displayedNotifications.filter(
        (n) => new Date(n.createdAt).getTime() >= startOfToday
      ),
    },
    {
      key: "earlier",
      label: t("earlier"),
      items: displayedNotifications.filter(
        (n) => new Date(n.createdAt).getTime() < startOfToday
      ),
    },
  ].filter((group) => group.items.length > 0);

  const hasNoNotifications = mergedNotifications.length === 0;
  const shouldDisableActions = isClearing || hasNoNotifications;

  const renderContent = () => {
    if (isInitialLoad && isLoading) {
      return (
        <div
          className="notifications__loading"
          role="status"
          aria-label={t("loading")}
        >
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} height={80} borderRadius={20} />
          ))}
        </div>
      );
    }

    return (
      <div className="notifications">
        <div className="notifications__header">
          {renderFilterTabs()}
          <div className="notifications__actions">
            <button
              type="button"
              className="notifications__action"
              onClick={handleMarkAllAsRead}
              disabled={shouldDisableActions}
            >
              <CheckIcon size={16} />
              {t("mark_all_as_read")}
            </button>
            <button
              type="button"
              className="notifications__action notifications__action--quiet"
              onClick={handleClearAll}
              disabled={shouldDisableActions}
            >
              {t("clear_all")}
            </button>
          </div>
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
            {hasNoNotifications && !isClearing ? (
              <div className="notifications__empty">
                <div className="notifications__icon-container">
                  <BellIcon size={24} />
                </div>
                <h2>{t("empty_title")}</h2>
                <p>
                  {filter === "unread"
                    ? t("empty_filter_description")
                    : t("empty_description")}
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
