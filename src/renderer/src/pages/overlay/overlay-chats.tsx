import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { logger } from "@renderer/logger";

import {
  fetchLastMessage,
  type ChatGroup,
  type MessappProfile,
} from "../friends/messapp/api";
import { chatToken } from "../friends/messapp/e2ee-chat";
import { stripEffects } from "../friends/messapp/effects-core";
import { groupInitials, groupTitle } from "../friends/messapp/groups-core";
import { klipyGif } from "../friends/messapp/klipy-core";
import { shownName } from "../friends/messapp/profile-merge";
import { sortByRecency, type LastMessage } from "../friends/messapp/recency";
import { onRoomsSynced } from "../friends/messapp/synced-rooms";
import { useGroups } from "../friends/messapp/use-groups";
import { useLastMessages } from "../friends/messapp/use-last-messages";
import {
  currentUserId,
  useAcceptedFriends,
} from "../friends/messapp/use-messapp";
import { EmojiText } from "../friends/emoji-text";
import { PersonAvatar } from "../friends/person-avatar";
import { OverlayConversation } from "./overlay-conversation";
import { OverlayWindow, type WindowFrame } from "./overlay-window";

export interface OverlayChat {
  /** The friend, or the group standing in for one. */
  profile: MessappProfile;
  group?: ChatGroup;
}

type Access =
  | { state: "loading" | "signed_out" | "not_set_up" | "failed" }
  | { state: "ready"; userId: string };

/** The overlay only opens chats this device already reads; the Friends page sets it up. */
const checkAccess = async (): Promise<Access> => {
  const userId = await currentUserId();
  if (!userId) return { state: "signed_out" };
  const { registered } = await window.electron.chatStatus(await chatToken());
  return registered ? { state: "ready", userId } : { state: "not_set_up" };
};

export function OverlayChats({
  frame,
  hidden,
}: Readonly<{ frame: WindowFrame; hidden: boolean }>) {
  const { t } = useTranslation("overlay");
  const [access, setAccess] = useState<Access>({ state: "loading" });

  useEffect(() => {
    checkAccess()
      .then(setAccess)
      .catch((err) => {
        logger.error("Failed to open chats in the overlay", err);
        setAccess({ state: "failed" });
      });
  }, []);

  return (
    <OverlayWindow frame={frame} hidden={hidden}>
      {access.state === "ready" ? (
        <Chats userId={access.userId} />
      ) : (
        <>
          <h2 className="overlay__title">{t("chats")}</h2>
          <p className="overlay__muted" role="status">
            {t(`chats_${access.state}`)}
          </p>
        </>
      )}
    </OverlayWindow>
  );
}

/** When each group last had a message; it sorts them among the friends. */
function useGroupTimes(groups: ChatGroup[] | null, refreshKey: number) {
  const [times, setTimes] = useState<Map<string, LastMessage>>(new Map());

  useEffect(() => {
    if (!groups) return;
    let cancelled = false;
    Promise.all(
      groups.map(async ({ id }) => {
        const message = await fetchLastMessage(id);
        return message
          ? [
              [
                id,
                { createdAt: message.created_at, mine: false, text: null },
              ] as const,
            ]
          : [];
      })
    )
      .then((entries) => !cancelled && setTimes(new Map(entries.flat())))
      .catch((err) => logger.error("Failed to load group times", err));
    return () => {
      cancelled = true;
    };
  }, [groups, refreshKey]);

  return times;
}

function Chats({ userId }: Readonly<{ userId: string }>) {
  const { t } = useTranslation("overlay");
  const { t: tc } = useTranslation("messapp");
  const [openId, setOpenId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const friends = useAcceptedFriends(userId);
  const { groups } = useGroups(userId);
  const last = useLastMessages(userId, friends, null, refreshKey);
  const groupTimes = useGroupTimes(groups, refreshKey);

  useEffect(() => onRoomsSynced(() => setRefreshKey((key) => key + 1)), []);

  const chats: OverlayChat[] = sortByRecency(
    [
      ...friends.map(({ profile }) => ({ profile })),
      ...(groups ?? []).map((group) => ({
        group,
        profile: {
          id: group.id,
          username: groupTitle(group, userId, tc("group")),
          unique_tag: null,
          public_key: null,
        },
      })),
    ],
    new Map([...last, ...groupTimes])
  );

  const open = chats.find((chat) => chat.profile.id === openId);
  if (open) {
    return (
      <OverlayConversation
        key={open.profile.id}
        userId={userId}
        chat={open}
        onBack={() => setOpenId(null)}
      />
    );
  }

  const previewOf = (chat: OverlayChat) => {
    if (chat.group) return tc("group");
    const message = last.get(chat.profile.id);
    if (!message || message.cached || message.text === null) return null;
    const text =
      (klipyGif(message.text) && tc("attach_gif")) ||
      stripEffects(message.text) ||
      tc("sent_attachment");
    return message.mine ? `${tc("you")}: ${text}` : text;
  };

  return (
    <>
      <h2 className="overlay__title">{t("chats")}</h2>
      {chats.length === 0 && (
        <p className="overlay__muted">{t("chats_empty")}</p>
      )}
      <ul className="overlay__list">
        {chats.map((chat) => {
          const preview = previewOf(chat);
          return (
            <li key={chat.profile.id}>
              <button
                type="button"
                className="overlay__chat"
                onClick={() => setOpenId(chat.profile.id)}
              >
                <PersonAvatar
                  profile={chat.profile}
                  initials={chat.group && groupInitials(chat.group, userId)}
                />
                <span className="overlay__chat-text">
                  <span className="overlay__name">
                    {shownName(chat.profile)}
                  </span>
                  {preview && (
                    <span className="overlay__preview">
                      <EmojiText text={preview} />
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
