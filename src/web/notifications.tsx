import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { BellIcon } from "@primer/octicons-react";

import { CheckboxField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import {
  MESSAPP_PUBLISHABLE_KEY,
  MESSAPP_URL,
  messapp,
} from "@renderer/pages/friends/messapp/client";
import {
  chatToken,
  useE2eePhase,
} from "@renderer/pages/friends/messapp/e2ee-chat";
import { keepChecking } from "@renderer/pages/friends/messapp/keep-checking";
import { useMutedChats } from "@renderer/pages/friends/messapp/muted-chats";
import { useMyStatus } from "@renderer/pages/friends/messapp/my-status";
import { onReturn } from "@renderer/pages/friends/messapp/on-return";
import {
  pushedRing,
  pushPath,
} from "@renderer/pages/friends/messapp/push-core";
import { offerRing } from "@renderer/pages/friends/messapp/pushed-ring";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { ChatNotice } from "@renderer/pages/friends/security/chat-banner";
import { notificationState } from "./notifications-core";
import {
  clearShown,
  dropSubscription,
  subscribe,
  supportsPush,
} from "./push-browser";

/** The toast tells where to click in the browser. */
const HOW_TO_FIX_MS = 10_000;
/** The server's limit for one browser. */
const MAX_MUTED = 1000;

const savedKey = (userId: string) => `chimaera-notifications:${userId}`;

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const listen = (listener: () => void) => {
  listeners.add(listener);
  // The permission can change in the browser's settings, and the answer in another tab.
  const stopReturn = onReturn(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    stopReturn();
    window.removeEventListener("storage", listener);
  };
};

const useNotificationState = (userId: string | null) =>
  useSyncExternalStore(listen, () =>
    notificationState(
      supportsPush ? Notification.permission : null,
      userId && localStorage.getItem(savedKey(userId))
    )
  );

const save = (userId: string, answer: "on" | "off") => {
  localStorage.setItem(savedKey(userId), answer);
  changed();
};

const turnOff = (userId: string) => {
  save(userId, "off");
  dropSubscription().catch((err) =>
    logger.error("Failed to turn off notifications", err)
  );
};

/** Run it from a press: browsers ask for the permission only then. */
const useTurnOn = (userId: string | null) => {
  const { t } = useTranslation("web");
  const { showErrorToast, showWarningToast } = useToast();
  return async () => {
    if (!userId) return;
    try {
      const permission = await Notification.requestPermission();
      changed();
      if (permission === "denied")
        showWarningToast(
          t("notifications_blocked"),
          t("notifications_allow"),
          HOW_TO_FIX_MS
        );
      if (permission !== "granted") return;
      await subscribe();
      save(userId, "on");
    } catch (err) {
      logger.error("Failed to turn on notifications", err);
      showErrorToast(t("notifications_failed"));
    }
  };
};

/** Tells the server whether this page is on screen. Closing the page must not cut it off. */
const tellOnScreen = async (
  installation: string,
  token: string,
  onScreen: boolean
) => {
  const answer = await fetch(`${MESSAPP_URL}/rest/v1/rpc/set_push_on_screen`, {
    method: "POST",
    keepalive: true,
    headers: {
      apikey: MESSAPP_PUBLISHABLE_KEY,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      target_installation_id: installation,
      on_screen: onScreen,
    }),
  });
  if (!answer.ok) throw new Error(`The server answered ${answer.status}`);
};

/** Gives the server this browser's address. The address is a credential: never log it. */
const register = async (isCurrent: () => boolean) => {
  const { deviceId } = await window.electron.chatStatus(await chatToken());
  if (!deviceId) throw new Error("This browser is no chat device");
  const subscription = await subscribe();
  if (!isCurrent()) return null;
  const installation = `chimaera-${deviceId}`;
  const { error } = await messapp.rpc("register_push_device", {
    target_installation_id: installation,
    target_platform: "web",
    target_push_token: JSON.stringify(subscription),
  });
  if (error) throw new Error(error.message);
  return installation;
};

/** Keeps the server able to notify this browser, and quiet while the page is on screen. */
const useRegistration = (userId: string | null) => {
  const phase = useE2eePhase();
  const on = useNotificationState(userId) === "on";
  const muted = useMutedChats(userId);
  const quiet = useMyStatus() === "dnd";
  const [installation, setInstallation] = useState<string | null>(null);
  const active = userId !== null && on && phase === "ready";

  // Taken off the account's devices. The chats come back only with the recovery code.
  const removed = phase === "recover";
  useEffect(() => {
    if (!removed) return;
    dropSubscription().catch((err) =>
      logger.error("Failed to drop notifications", err)
    );
  }, [removed]);

  useEffect(() => {
    if (!active) return;
    let left = false;
    let id: string | null = null;
    let token = "";
    const stop = keepChecking(async () => {
      try {
        id ??= await register(() => !left);
        if (left || !id) return;
        setInstallation(id);
        token = await chatToken();
        // It can be hidden or shown again while that is on its way, and nothing else says so then.
        let told: boolean;
        do {
          told = !document.hidden;
          await tellOnScreen(id, token, told);
        } while (told === document.hidden && !left);
      } catch (err) {
        // Tried again in a minute.
        logger.error("Failed to keep notifications on", err);
      }
    });
    const onHidden = () => {
      if (!document.hidden || !id || !token) return;
      tellOnScreen(id, token, false).catch((err) =>
        logger.warn("Failed to say that the page is hidden", err)
      );
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      left = true;
      stop();
      document.removeEventListener("visibilitychange", onHidden);
      setInstallation(null);
    };
  }, [userId, active]);

  useEffect(() => {
    if (!installation) return;
    let saved = false;
    // Tried again until the server has it, because it decides what to send.
    return keepChecking(async () => {
      if (saved) return;
      const { error } = await messapp
        .from("push_devices")
        .update({
          muted_chats: muted.slice(0, MAX_MUTED),
          do_not_disturb: quiet,
        })
        .eq("installation_id", installation);
      if (error) logger.error("Failed to save quiet chats", error.message);
      else saved = true;
    });
  }, [installation, muted, quiet]);
};

/** Shows the call of a tapped notification. An address must never answer it by itself. */
const openRing = (data: Record<string, string>) => {
  const pushed = pushedRing(data);
  if (pushed) offerRing({ ...pushed, answer: false });
};

/** App-wide: registers this browser, clears what the page now shows, and opens tapped chats. */
export const useNotifications = (userId: string | null) => {
  useRegistration(userId);

  const navigate = useNavigate();
  const latest = useRef(navigate);
  useEffect(() => {
    latest.current = navigate;
  });

  // A tap that opened this page names the call in the address.
  const { search } = useLocation();
  useEffect(() => {
    openRing(Object.fromEntries(new URLSearchParams(search)));
  }, [search]);

  useEffect(() => {
    if (!supportsPush) return;
    const clear = () => {
      if (document.hidden) return;
      clearShown().catch((err) =>
        logger.warn("Failed to clear notifications", err)
      );
    };
    const onMessage = ({ data }: MessageEvent) => {
      if (!data?.opened) return;
      latest.current(pushPath(data.opened));
      openRing(data.opened);
    };
    clear();
    const stopReturn = onReturn(clear);
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => {
      stopReturn();
      navigator.serviceWorker.removeEventListener("message", onMessage);
    };
  }, []);
};

/** Above the chats: offers notifications until the person answers. */
export function NotificationsNotice() {
  const { t } = useTranslation("web");
  const userId = useMessappUserId();
  const ready = useE2eePhase() === "ready";
  const state = useNotificationState(userId);
  const turnOn = useTurnOn(userId);
  if (!userId || !ready || state !== "ask") return null;

  return (
    <ChatNotice
      icon={<BellIcon size={16} />}
      title={t("notifications_title")}
      description={t("notifications_offer")}
      action={t("notifications_action")}
      onAction={() => void turnOn()}
      onDismiss={() => save(userId, "off")}
    />
  );
}

/** Settings > Notifications. */
export function NotificationsSetting() {
  const { t } = useTranslation("web");
  const userId = useMessappUserId();
  const state = useNotificationState(userId);
  const turnOn = useTurnOn(userId);
  if (state === "unsupported")
    return (
      <section className="settings-context-panel__group">
        <p>{t("notifications_unsupported")}</p>
      </section>
    );

  const on = state === "on";
  return (
    <section className="settings-context-panel__group">
      <CheckboxField
        label={t("notifications_switch")}
        checked={on}
        onChange={() => {
          if (on && userId) turnOff(userId);
          else void turnOn();
        }}
      />
      <p>{t("notifications_hint")}</p>
      <p>{t("notifications_closed_hint")}</p>
      {state === "blocked" && (
        <p role="status">
          <strong>{t("notifications_blocked")}.</strong>{" "}
          {t("notifications_allow")}
        </p>
      )}
    </section>
  );
}
