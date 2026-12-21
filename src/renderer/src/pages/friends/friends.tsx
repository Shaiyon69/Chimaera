import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { CommentDiscussionIcon } from "@primer/octicons-react";

import { useLastMessages } from "./messapp/use-last-messages";
import { useMessapp } from "./messapp/use-messapp";
import { usePresence } from "./messapp/presence";
import { setViewingPeer } from "./messapp/unread";
import { groupTitle } from "./messapp/groups-core";
import { useGroups } from "./messapp/use-groups";
import { GroupMembers } from "./group-members";
import { FriendsList } from "./friends-list";
import { ChatPanel } from "./chat-panel";
import { ChatBanner } from "./security/chat-banner";
import type { FriendRow } from "./messapp/api";
import "./friends.scss";

export default function Friends() {
  const { t } = useTranslation("messapp");
  const messappState = useMessapp();
  const [active, setActive] = useState<FriendRow | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const { groups, refreshGroups } = useGroups(messappState.userId);
  // Looked up each time, so leaving or being removed closes the chat by itself.
  const activeGroup = groups?.find((group) => group.id === activeGroupId);
  const activeId = activeGroup?.id ?? active?.profile.id ?? null;
  const openGroup = (groupId: string) => {
    setActive(null);
    setActiveGroupId(groupId);
  };
  const [activity, setActivity] = useState(0);
  // Stable so the chat's realtime subscription isn't rebuilt on every render.
  const bumpActivity = useCallback(() => setActivity((n) => n + 1), []);
  const lastMessages = useLastMessages(
    messappState.userId,
    messappState.friends,
    messappState.keyring,
    activity
  );

  const presenceOf = usePresence(
    messappState.friends
      .filter((f) => f.friendship.status === "accepted")
      .map((f) => f.profile.id)
  );

  // Signing out (from the profile modal) must not leave the last chat open for the next account.
  useEffect(() => {
    setActive(null);
    setActiveGroupId(null);
  }, [messappState.userId]);
  // A message notification links here with the chat to open: a group id or a friend's id.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedChat = searchParams.get("chat");
  const linkedGroup = groups?.find((group) => group.id === linkedChat);
  const linkedFriend = messappState.friends.find(
    (f) => f.profile.id === linkedChat && f.friendship.status === "accepted"
  );
  useEffect(() => {
    if (!linkedGroup && !linkedFriend) return;
    setActiveGroupId(linkedGroup?.id ?? null);
    setActive(linkedGroup ? null : (linkedFriend ?? null));
    setSearchParams({}, { replace: true });
  }, [linkedGroup, linkedFriend, setSearchParams]);

  // Tells the inbox which chat is on screen so its messages count as read.
  useEffect(() => {
    setViewingPeer(activeId);
    return () => setViewingPeer(null);
  }, [activeId]);

  if (!messappState.ready) {
    return (
      <div className="friends" aria-busy="true">
        <div className="friends__list skeleton friends__skeleton" />
        <div className="friends__chat skeleton friends__skeleton" />
      </div>
    );
  }
  // Signing in lives behind the profile button at the top right, the one entry point.
  if (!messappState.userId) {
    return (
      <div className="friends__placeholder">
        <CommentDiscussionIcon size={32} />
        <p className="friends__empty">{t("signed_out")}</p>
        <p className="friends__hint">{t("signed_out_hint")}</p>
      </div>
    );
  }

  return (
    <div className="friends">
      <FriendsList
        userId={messappState.userId}
        friends={messappState.friends}
        friendsStatus={messappState.friendsStatus}
        groups={groups}
        activeId={activeId}
        lastMessages={lastMessages}
        presenceOf={presenceOf}
        onSelect={(friend) => {
          setActiveGroupId(null);
          setActive(friend);
        }}
        onSelectGroup={openGroup}
        onGroupCreated={async (groupId) => {
          await refreshGroups();
          openGroup(groupId);
        }}
        onChanged={messappState.refreshFriends}
        onRetry={async () => {
          await Promise.all([messappState.retryFriends(), refreshGroups()]);
        }}
      />

      <section className="friends__chat">
        <ChatBanner />
        {activeGroup ? (
          <ChatPanel
            key={activeGroup.id}
            userId={messappState.userId}
            group={activeGroup}
            peer={{
              id: activeGroup.id,
              username: groupTitle(
                activeGroup,
                messappState.userId,
                t("group")
              ),
              unique_tag: null,
              public_key: null,
            }}
            membersPanel={
              <GroupMembers
                userId={messappState.userId}
                group={activeGroup}
                friends={messappState.friends
                  .filter((f) => f.friendship.status === "accepted")
                  .map((f) => f.profile)}
                onChanged={refreshGroups}
              />
            }
            onRemoved={async () => {
              setActiveGroupId(null);
              await refreshGroups();
            }}
            presence={presenceOf(activeGroup.id)}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
          />
        ) : active ? (
          <ChatPanel
            key={active.profile.id}
            userId={messappState.userId}
            peer={active.profile}
            friendshipId={active.friendship.id}
            onRemoved={async () => {
              setActive(null);
              await messappState.refreshFriends();
            }}
            presence={presenceOf(active.profile.id)}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
            onActivity={bumpActivity}
          />
        ) : (
          <div className="friends__placeholder">
            <CommentDiscussionIcon size={32} />
            <p className="friends__empty">{t("select_friend")}</p>
            <p className="friends__hint">{t("select_friend_hint")}</p>
          </div>
        )}
      </section>
    </div>
  );
}
