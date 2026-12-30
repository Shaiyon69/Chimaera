import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CommentDiscussionIcon } from "@primer/octicons-react";

import { useLastMessages } from "./messapp/use-last-messages";
import { useMessapp } from "./messapp/use-messapp";
import { usePresence } from "./messapp/presence";
import { setViewingPeer } from "./messapp/unread";
import { groupInitials, groupProfile } from "./messapp/groups-core";
import { refreshInbox } from "./messapp/use-dm-inbox";
import { useGroups } from "./messapp/use-groups";
import { useServers } from "./messapp/use-servers";
import { ChannelPanel } from "./channel-panel";
import { ChatStart } from "./chat-start";
import { useE2eePhase } from "./messapp/e2ee-chat";
import { NotReadyChat } from "./not-ready-chat";
import { GroupMembers } from "./group-members";
import { FriendsList } from "./friends-list";
import { ChatPanel } from "./chat-panel";
import { ForwardModal } from "./forward-modal";
import { ChatBanner } from "./security/chat-banner";
import type { FriendRow } from "./messapp/api";
import type { Forward } from "./messapp/send-forward";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { isWebsite, keepsViewInUrl, useMobileLayout } from "@renderer/device";
import "./friends.scss";

interface FriendsProps {
  /** Website only: what stands above an open chat. */
  notice?: ReactNode;
}

export default function Friends({ notice }: Readonly<FriendsProps>) {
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
  const mobileLayout = useMobileLayout();
  const [searchParams, setSearchParams] = useSearchParams();
  // Phone: an open chat fills the screen and is a history entry (?open=), so Android's back
  // gesture returns to the list like any other screen. The website does it in both views,
  // because a resize can switch them while the chat is open.
  const openParam = searchParams.get("open");
  const openRef = useRef(openParam);
  openRef.current = openParam;
  const pushOpen = (id: string) => {
    // From one chat straight to another, Back still leads to the list.
    // An address on the website can name a chat that is not there: then no chat is replaced.
    if (keepsViewInUrl) {
      setSearchParams(
        { open: id },
        { replace: Boolean(openParam) && (!isWebsite || activeId !== null) }
      );
    }
  };
  // The website's list is always the entry before an open chat. The person may have left already.
  const leaveChat = () => {
    if (openRef.current === activeId) navigate(-1);
  };
  // A message picked in the list's search; the chat it is in clears it once shown.
  const [jump, setJump] = useState<{ chat: string; message: string } | null>(
    null
  );
  const jumped = useCallback(() => setJump(null), []);
  // A message on its way to other chats, while they are being picked.
  const [forward, setForward] = useState<Forward | null>(null);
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
  // The apps show a chat in every phase, because the old format needs no setup.
  const phase = useE2eePhase();
  const startPhase = isWebsite && phase !== "ready" ? phase : null;
  // The website cannot read the previews before its chat is open.
  useEffect(() => {
    if (isWebsite && phase === "ready") bumpActivity();
  }, [phase, bumpActivity]);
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
  // On the website ?open= can also come first: a reload, the Forward button or a typed address.
  const linkedChat =
    searchParams.get("chat") ??
    (isWebsite && openParam !== activeId ? openParam : null);
  const linkedGroup = groups?.find((group) => group.id === linkedChat);
  const linkedFriend = messappState.friends.find(
    (f) => f.profile.id === linkedChat && f.friendship.status === "accepted"
  );
  const linkedChannel = servers.list?.channels.find(
    (channel) => channel.id === linkedChat && channel.type === "text"
  );
  // Back can also lead to a chat that is gone, which shows the list like no chat does.
  const showsNoChat =
    !openParam ||
    (isWebsite &&
      openParam !== activeId &&
      !linkedGroup &&
      !linkedFriend &&
      !linkedChannel);
  useEffect(() => {
    if (!keepsViewInUrl || !showsNoChat) return;
    setActive(null);
    setActiveGroupId(null);
    setActiveChannelId(null);
  }, [openParam, showsNoChat]);
  useEffect(() => {
    if (!linkedGroup && !linkedFriend && !linkedChannel) return;
    setActiveChannelId(linkedChannel?.id ?? null);
    setActiveGroupId(linkedGroup?.id ?? null);
    setActive(linkedGroup ? null : (linkedFriend ?? null));
    // Back must reach the list, so a chat opened by its address gets the list put under it.
    const hasListBefore =
      !searchParams.has("chat") && window.history.state?.idx;
    if (isWebsite && !hasListBefore) {
      navigate("/friends", { replace: true });
      navigate(`/friends?open=${linkedChat}`);
      return;
    }
    setSearchParams(keepsViewInUrl && linkedChat ? { open: linkedChat } : {}, {
      replace: true,
    });
  }, [
    linkedGroup,
    linkedFriend,
    linkedChannel,
    linkedChat,
    searchParams,
    setSearchParams,
    navigate,
  ]);

  // Tells the inbox which chat is on screen so its messages count as read.
  // A chat that only says it is not ready was not read.
  const readId = !startPhase || activeChannel ? activeId : null;
  useEffect(() => {
    setViewingPeer(readId);
    return () => setViewingPeer(null);
  }, [readId]);

  if (!messappState.ready) {
    if (mobileLayout) {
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
        {isWebsite ? notice : <ChatBanner />}
        {startPhase && (activeGroup || active) ? (
          <NotReadyChat
            key={activeId}
            userId={messappState.userId}
            phase={startPhase}
            peer={
              active?.profile ??
              groupProfile(activeGroup!, messappState.userId, t("group"))
            }
            friendshipId={active?.friendship.id}
            presence={active ? presenceOf(active.profile.id) : undefined}
            initials={
              activeGroup && groupInitials(activeGroup, messappState.userId)
            }
            onRemoved={async () => {
              leaveChat();
              await messappState.retryFriends();
            }}
            onBack={mobileLayout ? () => navigate(-1) : undefined}
          />
        ) : activeGroup ? (
          <ChatPanel
            key={activeGroup.id}
            userId={messappState.userId}
            group={activeGroup}
            peer={groupProfile(activeGroup, messappState.userId, t("group"))}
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
            onGroupChanged={refreshGroups}
            onRemoved={async () => {
              if (isWebsite) leaveChat();
              else setActiveGroupId(null);
              await refreshGroups();
            }}
            presence={presenceOf(activeGroup.id)}
            jumpTo={jump?.chat === activeGroup.id ? jump.message : undefined}
            onJumped={jumped}
            onForward={setForward}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
            onBack={mobileLayout ? () => navigate(-1) : undefined}
          />
        ) : active ? (
          <ChatPanel
            key={active.profile.id}
            userId={messappState.userId}
            peer={active.profile}
            friendshipId={active.friendship.id}
            onRemoved={async () => {
              if (isWebsite) leaveChat();
              else setActive(null);
              await messappState.refreshFriends();
            }}
            presence={presenceOf(active.profile.id)}
            jumpTo={jump?.chat === active.profile.id ? jump.message : undefined}
            onJumped={jumped}
            onForward={setForward}
            keyring={messappState.keyring}
            onUnlock={messappState.unlock}
            onActivity={bumpActivity}
            onBack={mobileLayout ? () => navigate(-1) : undefined}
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
            onBack={mobileLayout ? () => navigate(-1) : undefined}
          />
        ) : startPhase ? (
          <ChatStart userId={messappState.userId} phase={startPhase} />
        ) : (
          <div className="friends__placeholder">
            <CommentDiscussionIcon size={32} />
            <p className="friends__empty">{t("select_friend")}</p>
            <p className="friends__hint">{t("select_friend_hint")}</p>
          </div>
        )}
      </section>
      {forward && messappState.userId && (
        <ForwardModal
          userId={messappState.userId}
          keyring={messappState.keyring}
          what={forward}
          friends={messappState.friends.filter(
            (f) =>
              f.friendship.status === "accepted" && f.profile.id !== activeId
          )}
          groups={(groups ?? []).filter((group) => group.id !== activeId)}
          onSent={bumpActivity}
          onClose={() => setForward(null)}
        />
      )}
    </div>
  );
}
