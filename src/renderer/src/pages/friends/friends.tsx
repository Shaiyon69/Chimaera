import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CommentDiscussionIcon } from "@primer/octicons-react";

import { useLastMessages } from "./messapp/use-last-messages";
import { useMessapp } from "./messapp/use-messapp";
import { usePresence } from "./messapp/presence";
import { setViewingPeer } from "./messapp/unread";
import { groupTitle } from "./messapp/groups-core";
import { refreshInbox } from "./messapp/use-dm-inbox";
import { useGroups } from "./messapp/use-groups";
import { useServers } from "./messapp/use-servers";
import { ChannelPanel } from "./channel-panel";
import { GroupMembers } from "./group-members";
import { FriendsList } from "./friends-list";
import { ChatPanel } from "./chat-panel";
import { type Forward, ForwardModal } from "./forward-modal";
import { ChatBanner } from "./security/chat-banner";
import type { FriendRow } from "./messapp/api";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { isMobile } from "@renderer/helpers";
import "./friends.scss";

export default function Friends() {
  const { t } = useTranslation("messapp");
  const messappState = useMessapp();
  const [active, setActive] = useState<FriendRow | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const { groups, refreshGroups } = useGroups(messappState.userId);
  // Looked up each time, so leaving or being removed closes the chat by itself.
  const activeGroup = groups?.find((group) => group.id === activeGroupId);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const servers = useServers(messappState.userId);
  const activeChannel = servers.list?.channels.find(
    (channel) => channel.id === activeChannelId
  );
  const activeId =
    activeGroup?.id ?? active?.profile.id ?? activeChannel?.id ?? null;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Phone: an open chat fills the screen and is a history entry (?open=), so Android's back
  // gesture returns to the list like any other screen.
  const openParam = searchParams.get("open");
  const pushOpen = (id: string) => {
    // Forwarding goes from one chat to another; Back still leads to the list.
    if (isMobile) {
      setSearchParams({ open: id }, { replace: Boolean(openParam) });
    }
  };
  useEffect(() => {
    if (!isMobile || openParam) return;
    setActive(null);
    setActiveGroupId(null);
    setActiveChannelId(null);
  }, [openParam]);
  // A message picked in the list's search; the chat it is in clears it once shown.
  const [jump, setJump] = useState<{ chat: string; message: string } | null>(
    null
  );
  const jumped = useCallback(() => setJump(null), []);
  // A message on its way to another chat; `chat` is set once one is picked.
  const [forward, setForward] = useState<{
    chat: string | null;
    what: Forward;
  } | null>(null);
  const askForward = useCallback(
    (what: Forward) => setForward({ chat: null, what }),
    []
  );
  const forwarded = useCallback(() => setForward(null), []);
  const openGroup = (groupId: string) => {
    setForward(null);
    setActive(null);
    setActiveChannelId(null);
    setActiveGroupId(groupId);
    pushOpen(groupId);
  };
  const openChannel = (channelId: string) => {
    setForward(null);
    setActive(null);
    setActiveGroupId(null);
    setActiveChannelId(channelId);
    pushOpen(channelId);
  };
  const openFriend = (friend: FriendRow) => {
    setForward(null);
    setActiveGroupId(null);
    setActiveChannelId(null);
    setActive(friend);
    pushOpen(friend.profile.id);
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

  // Apart from the friends, so opening a group does not rejoin every friend's channel.
  const memberPresence = usePresence(
    activeGroup?.members.map((m) => m.profile.id) ?? []
  );

  // Signing out (from the profile modal) must not leave the last chat open for the next account.
  useEffect(() => {
    setActive(null);
    setActiveGroupId(null);
    setActiveChannelId(null);
    setForward(null);
  }, [messappState.userId]);
  // A message notification links here with the chat to open: a group's, friend's or channel's id.
  const linkedChat = searchParams.get("chat");
  const linkedGroup = groups?.find((group) => group.id === linkedChat);
  const linkedFriend = messappState.friends.find(
    (f) => f.profile.id === linkedChat && f.friendship.status === "accepted"
  );
  const linkedChannel = servers.list?.channels.find(
    (channel) => channel.id === linkedChat && channel.type === "text"
  );
  useEffect(() => {
    if (!linkedGroup && !linkedFriend && !linkedChannel) return;
    setActiveChannelId(linkedChannel?.id ?? null);
    setActiveGroupId(linkedGroup?.id ?? null);
    setActive(linkedGroup ? null : (linkedFriend ?? null));
    setSearchParams(isMobile && linkedChat ? { open: linkedChat } : {}, {
      replace: true,
    });
  }, [linkedGroup, linkedFriend, linkedChannel, linkedChat, setSearchParams]);

  // Tells the inbox which chat is on screen so its messages count as read.
  useEffect(() => {
    setViewingPeer(activeId);
    return () => setViewingPeer(null);
  }, [activeId]);

  if (!messappState.ready) {
    if (isMobile) {
      return (
        <div className="friends" aria-busy="true">
          <div className="friends__list">
            <div className="friends__scroll">
              <SkeletonRows iconRadius="50%" />
            </div>
          </div>
        </div>
      );
    }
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
    <div className={`friends ${activeId ? "friends--chat-open" : ""}`}>
      <FriendsList
        userId={messappState.userId}
        friends={messappState.friends}
        friendsStatus={messappState.friendsStatus}
        groups={groups}
        servers={servers}
        activeId={activeId}
        lastMessages={lastMessages}
        presenceOf={presenceOf}
        onSelect={openFriend}
        onOpenMessage={(chat, message) => {
          const friend = messappState.friends.find(
            (f) => f.profile.id === chat
          );
          if (friend) openFriend(friend);
          else openGroup(chat);
          setJump({ chat, message });
        }}
        onSelectGroup={openGroup}
        onSelectChannel={openChannel}
        onGroupCreated={async (groupId) => {
          await refreshGroups();
          openGroup(groupId);
        }}
        onChanged={messappState.refreshFriends}
        onRefresh={async () => {
          bumpActivity();
          await Promise.all([
            messappState.refreshFriends(),
            refreshInbox(),
            refreshGroups(),
            servers.refreshServers(),
          ]);
        }}
        onRetry={async () => {
          await Promise.all([
            messappState.retryFriends(),
            refreshGroups(),
            servers.refreshServers(),
          ]);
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
            activeMembers={
              activeGroup.members.filter(
                (m) => memberPresence(m.profile.id).online
              ).length
            }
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
            jumpTo={jump?.chat === activeGroup.id ? jump.message : undefined}
            onJumped={jumped}
            onForward={askForward}
            forwarded={
              forward?.chat === activeGroup.id ? forward.what : undefined
            }
            onForwarded={forwarded}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
            onBack={isMobile ? () => navigate(-1) : undefined}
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
            jumpTo={jump?.chat === active.profile.id ? jump.message : undefined}
            onJumped={jumped}
            onForward={askForward}
            forwarded={
              forward?.chat === active.profile.id ? forward.what : undefined
            }
            onForwarded={forwarded}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
            onActivity={bumpActivity}
            onBack={isMobile ? () => navigate(-1) : undefined}
          />
        ) : activeChannel ? (
          <ChannelPanel
            key={activeChannel.id}
            userId={messappState.userId}
            channel={activeChannel}
            server={servers.list?.servers.find(
              (server) => server.id === activeChannel.serverId
            )}
            onRead={servers.markChannelRead}
            onBack={isMobile ? () => navigate(-1) : undefined}
          />
        ) : (
          <div className="friends__placeholder">
            <CommentDiscussionIcon size={32} />
            <p className="friends__empty">{t("select_friend")}</p>
            <p className="friends__hint">{t("select_friend_hint")}</p>
          </div>
        )}
      </section>
      {forward?.chat === null && (
        <ForwardModal
          userId={messappState.userId}
          friends={messappState.friends.filter(
            (f) =>
              f.friendship.status === "accepted" && f.profile.id !== activeId
          )}
          groups={(groups ?? []).filter((group) => group.id !== activeId)}
          onPickFriend={(friend) => {
            openFriend(friend);
            setForward({ chat: friend.profile.id, what: forward.what });
          }}
          onPickGroup={(groupId) => {
            openGroup(groupId);
            setForward({ chat: groupId, what: forward.what });
          }}
          onClose={() => setForward(null)}
        />
      )}
    </div>
  );
}
