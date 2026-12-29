import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  addPluginListener,
  invoke,
  type PluginListener,
} from "@tauri-apps/api/core";

import { isAndroidApp } from "@renderer/device";
import { logger } from "@renderer/logger";
import { messapp } from "./client";
import { chatToken, useE2eePhase } from "./e2ee-chat";
import { useMutedChats } from "./muted-chats";
import { useMyStatus } from "./my-status";
import { offerRing } from "./pushed-ring";
import { pushPath, pushedRing } from "./push-core";

const PLUGIN = "chat-push";
/** Do Not Disturb, as ChatNotification.kt knows it. */
const EVERY_CHAT = "*";
const INSTALLATION_KEY = "chat_push_installation_id";

let registered = false;

/** True while the server pushes to this phone, so the inbox stays quiet in the background. */
export const isPushRegistered = () => registered;

const call = <T>(command: string, args?: Record<string, unknown>) =>
  invoke<T>(`plugin:${PLUGIN}|${command}`, args);

interface ChatToast {
  room: string;
  /** The room is a server's channel. */
  isChannel?: boolean;
  senderId: string;
  name: string;
  picture?: string;
  /** The name of the group, or of the server and channel; absent in a DM. */
  group?: string;
  /** "sent a photo" */
  action: string;
  /** "Skibidi: sent a photo", for a toast titled with the group's name. */
  groupLine: string;
  /** It rings now; the in-game HUD and the phone's push show that by themselves. */
  isCall?: boolean;
}

/** A message that arrived while the app runs, with its sender's picture. */
export const showChatToast = (toast: ChatToast) => {
  const { room, isChannel, senderId, name, picture, group, action, groupLine } =
    toast;
  // Only the push plugin can put a picture on an Android notification.
  if (isAndroidApp && registered) {
    // In the background the server's push rings (CallNotification.kt).
    if (toast.isCall) return Promise.resolve();
    return call<void>("show_message", {
      text: action,
      // The same fields a push carries.
      data: {
        ...(isChannel
          ? { type: "channel_message", channel_id: room }
          : { type: "dm_message", dm_room_id: room }),
        sender_id: senderId,
        sender_name: name,
        ...(picture && { sender_picture: picture }),
        ...(group && { is_group: "true", group_name: group }),
      },
    });
  }
  return window.electron.showChatNotification(
    group ?? name,
    group ? groupLine : action,
    picture,
    toast.isCall
  );
};

// The prefix tells send-message-push that this phone can read Chimaera's messages. Once
// encrypted chat is set up, the rest is this phone's chat device id: the server then puts
// the message for that device in the push, and the phone opens it (chat/peek.rs).
const installationId = () => {
  const saved = localStorage.getItem(INSTALLATION_KEY);
  if (saved) return saved;
  const id = `chimaera-${crypto.randomUUID()}`;
  localStorage.setItem(INSTALLATION_KEY, id);
  return id;
};

const adoptDeviceId = async () => {
  const { deviceId } = await window.electron.chatStatus(await chatToken());
  if (deviceId) localStorage.setItem(INSTALLATION_KEY, `chimaera-${deviceId}`);
};

// The token is a credential: never log it.
const saveToken = async (token: string) => {
  const { error } = await messapp.rpc("register_push_device", {
    target_installation_id: installationId(),
    target_platform: "android",
    target_push_token: token,
  });
  if (error) throw new Error(error.message);
  registered = true;
};

/** Run before sign-out, while the session may still change its own row. */
export const disablePush = async () => {
  if (!isAndroidApp) return;
  registered = false;
  await call("forget_chats").catch((err) =>
    logger.error("Failed to clear chat notifications", err)
  );
  const { error } = await messapp
    .from("push_devices")
    .update({ enabled: false })
    .eq("installation_id", installationId());
  if (error) logger.error("Failed to turn off chat push", error.message);
};

/** Android: registers this phone for chat pushes and opens the chat of a tapped one. */
export function useChatPush(
  userId: string | null,
  blocked: ReadonlySet<string> | null
) {
  const navigate = useNavigate();
  const { t } = useTranslation("messapp");
  const phase = useE2eePhase();
  const muted = useMutedChats(userId);
  const quiet = useMyStatus() === "dnd";

  // Pushes arrive without the web page, so the phone keeps its own copy.
  useEffect(() => {
    if (!isAndroidApp || !userId) return;
    call("set_muted", {
      chats: quiet ? [EVERY_CHAT] : muted,
      // Left out until known: the phone then keeps the list it has.
      blocked: blocked ? [...blocked] : undefined,
    }).catch((err) => logger.error("Failed to save muted chats for push", err));
  }, [userId, muted, blocked, quiet]);

  const latest = useRef({ navigate, t });
  useEffect(() => {
    latest.current = { navigate, t };
  });

  useEffect(() => {
    if (!isAndroidApp || !userId) return;

    let cancelled = false;
    const listeners: PluginListener[] = [];
    const open = (data: Record<string, string>) => {
      latest.current.navigate(pushPath(data));
      const ring = pushedRing(data);
      if (ring) offerRing(ring);
    };

    const start = async () => {
      listeners.push(
        await addPluginListener(PLUGIN, "action", open),
        await addPluginListener(
          PLUGIN,
          "token",
          ({ token }: { token: string }) => {
            saveToken(token).catch((err) =>
              logger.error("Failed to refresh chat push", err)
            );
          }
        )
      );
      if (cancelled) return;

      // A tap that started the app came before these listeners.
      const launch = await call<{ data?: Record<string, string> }>(
        "take_launch_action"
      );
      if (launch.data) open(launch.data);
    };

    const started = start().catch((err) =>
      logger.error("Failed to listen for chat push", err)
    );

    return () => {
      cancelled = true;
      started.then(() =>
        listeners.forEach((listener) => void listener.unregister())
      );
    };
  }, [userId]);

  // Again after a restore, which gives this phone its chat device.
  useEffect(() => {
    if (!isAndroidApp || !userId || phase === "off" || phase === "loading")
      return;

    let cancelled = false;
    const start = async () => {
      const { t: translate } = latest.current;
      await call("create_channel", {
        id: "messages",
        name: translate("push_channel"),
        description: translate("push_channel_description"),
      });
      let { receive } = await call<{ receive: string }>("permission_state");
      if (receive === "prompt") {
        ({ receive } = await call<{ receive: string }>("request_permission"));
      }
      if (receive !== "granted" || cancelled) return;

      if (phase === "ready") {
        // Without it pushes still arrive, just without the message text.
        await adoptDeviceId().catch((err) =>
          logger.error("Failed to read the chat device for push", err)
        );
      }
      const { token } = await call<{ token: string }>("register");
      if (!cancelled) await saveToken(token);
    };

    start().catch((err) => logger.error("Failed to start chat push", err));

    return () => {
      cancelled = true;
      registered = false;
    };
  }, [userId, phase]);
}
