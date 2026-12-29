import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "@primer/octicons-react";

import { Button, Modal } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import type { ChatGroup, FriendRow, MessappProfile } from "./messapp/api";
import { FILE_ERROR_KEYS, ImageError } from "./messapp/attachments";
import type { DmKeyring } from "./messapp/dm-crypto";
import { groupInitials, groupTitle } from "./messapp/groups-core";
import { isOnlyLink } from "./messapp/link-preview-core";
import { shownName } from "./messapp/profile-merge";
import { type Forward, sendForward } from "./messapp/send-forward";
import { PersonAvatar } from "./person-avatar";

/** How long "Undo" shows; the message only goes out after it. */
const UNDO_MS = 5000;

/** "refused" can never work, so it offers no other try. */
type SendState = "waiting" | "sending" | "sent" | "failed" | "refused";

const BUTTON_KEYS = {
  waiting: "undo",
  sending: "sending",
  sent: "forward_sent",
  failed: "retry",
  refused: "forward_failed_row",
} as const;

const LOCKED = new Set<SendState>(["sending", "sent", "refused"]);

interface ForwardModalProps {
  userId: string;
  keyring: DmKeyring | null;
  what: Forward;
  friends: FriendRow[];
  groups: ChatGroup[];
  onSent: () => void;
  onClose: () => void;
}

/** Sends a message to any number of chats, each with a moment to undo. */
export function ForwardModal({
  userId,
  keyring,
  what,
  friends,
  groups,
  onSent,
  onClose,
}: Readonly<ForwardModalProps>) {
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const [states, setStates] = useState<Record<string, SendState | undefined>>(
    {}
  );
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const openRef = useRef(true);
  const waitingRef = useRef(
    new Map<
      string,
      { timer: ReturnType<typeof setTimeout>; send: () => void }
    >()
  );
  const messageIdsRef = useRef(new Map<string, string>());

  // Closing means "done": what still waits goes out now.
  // shortcut: quitting the app inside the undo window drops the forward; send on quit if that matters.
  useEffect(() => {
    const waiting = waitingRef.current;
    openRef.current = true;
    return () => {
      openRef.current = false;
      for (const { timer, send } of waiting.values()) {
        clearTimeout(timer);
        send();
      }
    };
  }, []);

  const chats: {
    profile: MessappProfile;
    initials?: string;
    isGroup: boolean;
  }[] = [
    ...friends.map(({ profile }) => ({ profile, isGroup: false })),
    ...groups.map((group) => ({
      profile: {
        id: group.id,
        username: groupTitle(group, userId, t("group")),
        unique_tag: null,
        public_key: null,
      },
      initials: groupInitials(group, userId),
      isGroup: true,
    })),
  ];

  const setState = (id: string, state?: SendState) =>
    setStates((current) => ({ ...current, [id]: state }));

  const send = async (to: MessappProfile, isGroup: boolean) => {
    waitingRef.current.delete(to.id);
    setState(to.id, "sending");
    const messageId = messageIdsRef.current.get(to.id) ?? crypto.randomUUID();
    messageIdsRef.current.set(to.id, messageId);
    try {
      await sendForward({ userId, keyring, to, isGroup, what, messageId });
      setState(to.id, "sent");
      onSent();
    } catch (err) {
      logger.error("Failed to forward message", err);
      const refused = err instanceof ImageError;
      let reason: string | undefined;
      if (refused) reason = t(FILE_ERROR_KEYS[err.kind]);
      else if (String(err).includes("KEY_CHANGED"))
        reason = t("forward_key_changed");
      setReasons((current) => ({
        ...current,
        [to.id]: reason ?? t("forward_failed_row"),
      }));
      setState(to.id, refused ? "refused" : "failed");
      if (!openRef.current) {
        showErrorToast(t("forward_failed_to", { name: shownName(to) }), reason);
      }
    }
  };

  const press = (to: MessappProfile, isGroup: boolean) => {
    const state = states[to.id];
    if (state && LOCKED.has(state)) return;
    if (state === "waiting") {
      clearTimeout(waitingRef.current.get(to.id)?.timer);
      waitingRef.current.delete(to.id);
      setState(to.id);
      return;
    }
    const go = () => void send(to, isGroup);
    waitingRef.current.set(to.id, {
      timer: setTimeout(go, UNDO_MS),
      send: go,
    });
    setState(to.id, "waiting");
  };

  // A link goes by its card's title, as the chat does not show its address either.
  const snippet =
    (what.preview && isOnlyLink(what.text) && what.preview.title) ||
    what.text ||
    what.file?.name;

  return (
    <Modal
      visible
      title={t("forward_to")}
      description={<span className="friends__forward-what">{snippet}</span>}
      onClose={onClose}
    >
      {chats.length === 0 && (
        <p className="friends__empty">{t("forward_nobody")}</p>
      )}
      <ul className="friends__group">
        {chats.map(({ profile, initials, isGroup }) => {
          const state = states[profile.id];
          return (
            <li key={profile.id} className="friends__forward-row">
              <PersonAvatar profile={profile} initials={initials} />
              <span className="friends__name">
                {shownName(profile)}
                {(state === "failed" || state === "refused") && (
                  <span className="friends__forward-failed" role="alert">
                    {reasons[profile.id]}
                  </span>
                )}
              </span>
              {/* One button through every step, so the keyboard's place is not lost. */}
              <Button
                theme={state ? "outline" : "primary"}
                className="friends__forward-send"
                aria-disabled={Boolean(state && LOCKED.has(state))}
                aria-describedby={`forward-${profile.id}`}
                onClick={() => press(profile, isGroup)}
              >
                {state === "sent" && <CheckIcon size={14} />}
                {t(state ? BUTTON_KEYS[state] : "send")}
              </Button>
              <span id={`forward-${profile.id}`} hidden>
                {shownName(profile)}
              </span>
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
