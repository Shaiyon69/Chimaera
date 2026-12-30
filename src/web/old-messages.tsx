import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";

import { Modal } from "@renderer/components/modal/modal";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import {
  hasKeyBackup,
  unlockKeyring,
} from "@renderer/pages/friends/messapp/api";
import {
  chatToken,
  useE2eePhase,
} from "@renderer/pages/friends/messapp/e2ee-chat";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { ChatNotice } from "@renderer/pages/friends/security/chat-banner";
import { UnlockForm } from "@renderer/pages/friends/unlock-form";
import { chatChannel } from "./chat/session";

/** `<flag>:<user id>` is "1" once the person said no. Settings still has it. */
const SKIPPED = "chimaera-old-pin-skipped";

const hasOldKey = chatChannel("chatHasOldKey");
const saveOldKey = chatChannel("chatSaveOldKey");

// The account whose old messages wait for its PIN. One value, so a PIN typed in Settings also ends
// the offer above the chats.
let lockedFor: string | null = null;
const listeners = new Set<() => void>();
const setLockedFor = (userId: string | null) => {
  lockedFor = userId;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const useLocked = () => {
  const userId = useMessappUserId();
  const locked = useSyncExternalStore(subscribe, () => lockedFor);
  return userId !== null && locked === userId;
};

/** Looks, each time chat opens, for old messages this browser has no key for. */
export function useOldMessagesCheck(userId: string | null) {
  const ready = useE2eePhase() === "ready";
  useEffect(() => {
    if (!userId || !ready) return;
    let left = false;
    (async () => {
      const locked =
        !(await hasOldKey(await chatToken())) && (await hasKeyBackup());
      if (!left && locked) setLockedFor(userId);
    })().catch((err) => logger.error("Failed to look for an old key", err));
    return () => {
      left = true;
      setLockedFor(null);
    };
  }, [userId, ready]);
}

const useUnlock = () => {
  const { t } = useTranslation("web");
  const { showSuccessToast } = useToast();
  return async (pin: string) => {
    const { privateJwk } = await unlockKeyring(pin);
    const token = await chatToken();
    await saveOldKey(token, privateJwk);
    setLockedFor(null);
    showSuccessToast(t("old_messages_unlocked"));
    // Each chat shows its old messages as soon as they are in. Opening a chat also brings them in.
    void window.electron
      .chatImportAll(token)
      .catch((err) => logger.error("Failed to copy old chats", err));
  };
};

/** Above the chats: offers the old PIN until it is used or the person says no, then `next`. */
export function OldMessagesNotice({ next }: Readonly<{ next: ReactNode }>) {
  const { t } = useTranslation("web");
  const userId = useMessappUserId();
  const locked = useLocked();
  const unlock = useUnlock();
  const [open, setOpen] = useState(false);
  const [, setSkipped] = useState(false);

  const flag = `${SKIPPED}:${userId}`;
  if (!locked || localStorage.getItem(flag) === "1") return next;

  return (
    <ChatNotice
      title={t("old_messages")}
      description={t("old_messages_offer")}
      action={t("old_messages_action")}
      onAction={() => setOpen(true)}
      onDismiss={() => {
        localStorage.setItem(flag, "1");
        setSkipped(true);
      }}
    >
      <Modal
        visible={open}
        title={t("old_messages_action")}
        onClose={() => setOpen(false)}
      >
        <UnlockForm onUnlock={unlock} inModal />
      </Modal>
    </ChatNotice>
  );
}

/** Settings > Privacy: the same, for someone who said no before. */
export function OldMessagesSetting() {
  const { t } = useTranslation("web");
  const locked = useLocked();
  const unlock = useUnlock();
  if (!locked) return null;

  return (
    <section className="settings-context-panel__group">
      <h3>{t("old_messages")}</h3>
      <UnlockForm onUnlock={unlock} inModal />
    </section>
  );
}
