import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertIcon, ArrowLeftIcon, BlockedIcon } from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { logger } from "@renderer/logger";
import {
  blockUser,
  removeFriendship,
  type MessappProfile,
} from "./messapp/api";
import { isNetworkError } from "./messapp/errors";
import type { E2eePhase } from "./messapp/e2ee-start-core";
import type { FriendPresence } from "./messapp/presence-core";
import { shownName } from "./messapp/profile-merge";
import { markRead } from "./messapp/unread";
import { ChatStart } from "./chat-start";
import { PersonAvatar } from "./person-avatar";
import { PresenceDot } from "./presence-dot";

interface NotReadyChatProps {
  userId: string;
  phase: Exclude<E2eePhase, "ready">;
  peer: MessappProfile;
  /** Set for a friend, who can be removed or blocked here. Not for a group. */
  friendshipId?: string;
  presence?: FriendPresence;
  initials?: string;
  onRemoved: () => Promise<void>;
  onBack?: () => void;
}

/** Stands where an encrypted chat opens, on the website until this browser can read them. */
export function NotReadyChat({
  userId,
  phase,
  peer,
  friendshipId,
  presence,
  initials,
  onRemoved,
  onBack,
}: Readonly<NotReadyChatProps>) {
  const { t } = useTranslation("messapp");
  const [confirming, setConfirming] = useState<"remove" | "block" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = shownName(peer);
  // Gone again in a moment, so no buttons that would only flash.
  const opening = phase === "off" || phase === "loading";

  const run = async (action: () => Promise<unknown>) => {
    setConfirming(null);
    setError(null);
    try {
      await action();
      await onRemoved();
    } catch (err) {
      logger.error("Failed to remove or block a friend", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  return (
    <div className="friends__thread">
      <header className="friends__header">
        {onBack && (
          <button
            type="button"
            className="friends__back"
            aria-label={t("back_to_chats")}
            onClick={onBack}
          >
            <ArrowLeftIcon size={20} />
          </button>
        )}
        <span className="friends__avatar">
          <PersonAvatar profile={peer} large initials={initials} />
          {presence && <PresenceDot status={presence.status} />}
        </span>
        <div className="friends__header-main">
          <h3 className="friends__title">{name}</h3>
          {presence && (
            <span className="friends__status">{t(presence.status)}</span>
          )}
        </div>
      </header>
      <ChatStart userId={userId} phase={phase} />
      <div className="friends__not-ready">
        {friendshipId && !opening && (
          <div className="friends__not-ready-actions">
            <Button theme="outline" onClick={() => setConfirming("remove")}>
              {t("remove_friend_title")}
            </Button>
            <Button theme="outline" onClick={() => setConfirming("block")}>
              <BlockedIcon size={16} />
              {t("block")}
            </Button>
          </div>
        )}
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
      </div>
      {friendshipId && (
        <>
          <ConfirmationModal
            visible={confirming === "remove"}
            title={t("remove_friend_named", { name })}
            descriptionText={t("remove_friend_confirm", { name })}
            onClose={() => setConfirming(null)}
            onConfirm={() => void run(() => removeFriendship(friendshipId))}
            cancelButtonLabel={t("keep_friend")}
            confirmButtonLabel={t("remove_friend_title")}
            confirmButtonIcon={<AlertIcon size={16} />}
            confirmButtonTheme="danger"
          />
          <ConfirmationModal
            visible={confirming === "block"}
            title={t("block_named", { name })}
            descriptionText={t("block_confirm_web", { name })}
            onClose={() => setConfirming(null)}
            onConfirm={() =>
              void run(async () => {
                await blockUser(userId, peer.id);
                // The chat leaves the list, so nothing else could clear its unread mark.
                markRead(peer.id);
              })
            }
            cancelButtonLabel={t("cancel")}
            confirmButtonLabel={t("block")}
            confirmButtonIcon={<BlockedIcon size={16} />}
            confirmButtonTheme="danger"
          />
        </>
      )}
    </div>
  );
}
