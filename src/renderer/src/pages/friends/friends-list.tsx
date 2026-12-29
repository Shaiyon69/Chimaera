import { iconImage } from "@shared";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import cn from "classnames";
import {
  BellIcon,
  BellSlashIcon,
  CheckIcon,
  CommentDiscussionIcon,
  CommentIcon,
  DotFillIcon,
  PersonAddIcon,
  PersonIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon,
  XIcon,
} from "@primer/octicons-react";
import { Tooltip } from "react-tooltip";

import { Button } from "@renderer/components";
import { ContextMenu } from "@renderer/components/context-menu/context-menu";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { EmojiText } from "./emoji-text";
import {
  acceptFriendRequest,
  fetchDmMembers,
  removeFriendship,
  searchProfiles,
  sendFriendRequest,
  type ChatGroup,
  type FriendRow,
  type MessappProfile,
} from "./messapp/api";
import { stripEffects } from "./messapp/effects-core";
import { logger } from "@renderer/logger";
import {
  hasEncryptedChats,
  isWebsite,
  useMobileLayout,
} from "@renderer/device";
import { useE2eePhase } from "./messapp/e2ee-chat";
import { isNetworkError } from "./messapp/errors";
import { groupInitials, groupProfile, groupTitle } from "./messapp/groups-core";
import { klipyGif } from "./messapp/klipy-core";
import { shownName } from "./messapp/profile-merge";
import {
  dmPeerRooms,
  sortByRecency,
  type LastMessage,
} from "./messapp/recency";
import { playtimeLabel, type FriendPresence } from "./messapp/presence-core";
import { useMinuteClock } from "./messapp/presence";
import { chatTime, pinnedFirst } from "./messapp/chat-feel-core";
import { toggleMuted, useMutedChats } from "./messapp/muted-chats";
import { readPinned, togglePinned } from "./messapp/pinned-chats";
import {
  markRead,
  markUnread,
  useLatestMessages,
  useUnreadPeers,
} from "./messapp/unread";
import type { FriendsStatus } from "./messapp/use-messapp";
import type { useServers } from "./messapp/use-servers";
import { MessageHits } from "./message-search";
import { AddFriendModal } from "./add-friend-modal";
import { NewGroupModal } from "./new-group-modal";
import { ActiveFriends } from "./active-friends";
import { PersonAvatar } from "./person-avatar";
import { PresenceDot } from "./presence-dot";
import { ServersPanel, isUnreadIn } from "./servers-panel";
import { StatusMenu } from "./status-menu";
import { PullToRefresh } from "@renderer/components/pull-to-refresh/pull-to-refresh";
import { useTouchGestures } from "./use-touch-gestures";

const TABS = [
  { key: "chats", Icon: CommentIcon },
  { key: "groups", Icon: CommentDiscussionIcon },
  { key: "servers", Icon: ServerIcon },
  { key: "friends", Icon: PersonIcon },
] as const;

type Tab = (typeof TABS)[number]["key"];

interface FriendsListProps {
  userId: string;
  friends: FriendRow[];
  friendsStatus: FriendsStatus;
  /** Null hides the section: not loaded, or the server has no groups yet. */
  groups: ChatGroup[] | null;
  servers: ReturnType<typeof useServers>;
  /** A friend's id, a group's or a channel's. */
  activeId: string | null;
  lastMessages: Map<string, LastMessage>;
  presenceOf: (id: string) => FriendPresence;
  onSelect: (friend: FriendRow) => void;
  onSelectGroup: (groupId: string) => void;
  onSelectChannel: (channelId: string) => void;
  /** `chatId` is a friend's id or a group's. */
  onOpenMessage: (chatId: string, messageId: string) => void;
  onGroupCreated: (groupId: string) => Promise<void>;
  onChanged: () => Promise<void>;
  onRetry: () => Promise<void>;
  /** Pulled down on a phone: loads all of the lists again. Fails when the network does. */
  onRefresh: () => Promise<void>;
}

function PersonLabel({
  profile,
  preview,
  presence,
  unread,
  initials,
  previewFirst,
  lastAt,
  pinned,
  muted,
}: Readonly<{
  profile: MessappProfile;
  preview?: string;
  presence?: FriendPresence;
  unread?: boolean;
  initials?: string;
  /** Chats lead with the last message; the friends list leads with what they play. */
  previewFirst?: boolean;
  /** When the chat's newest message came. */
  lastAt?: string;
  pinned?: boolean;
  muted?: boolean;
}>) {
  const isPlaying = !!presence?.playing;
  const { t } = useTranslation("messapp");
  const now = useMinuteClock();
  const time = playtimeLabel(presence?.playing?.startedAt, now);
  const playing = presence?.playing
    ? time
      ? t("playing_time", { game: presence.playing.title, time })
      : t("playing", { game: presence.playing.title })
    : undefined;
  // What they play leads; an unread message still wins so it is never missed.
  const subline =
    (unread || previewFirst ? preview : undefined) ??
    playing ??
    preview ??
    profile.status_text ??
    (presence ? t(presence.status) : undefined);

  return (
    <>
      {/* Decorative: the row's name and buttons already carry the person's name. */}
      <span
        className={`friends__avatar${isPlaying ? " friends__avatar--playing" : ""}`}
      >
        <PersonAvatar profile={profile} initials={initials} />
        {/* The ring already says "playing"; only Do Not Disturb adds to it. */}
        {presence && (!isPlaying || presence.status === "dnd") && (
          <PresenceDot status={presence.status} />
        )}
      </span>
      <span className="friends__person">
        <span
          className={`friends__name${unread ? " friends__name--unread" : ""}`}
        >
          {shownName(profile)}
        </span>
        {subline && (
          <span
            className={`friends__status${unread ? " friends__status--unread" : ""}${
              isPlaying && subline === playing
                ? " friends__status--playing"
                : ""
            }`}
          >
            <EmojiText text={subline} />
          </span>
        )}
      </span>
      {(lastAt || pinned || muted || unread) && (
        <span className="friends__meta">
          {lastAt && (
            <time
              className="friends__when"
              dateTime={lastAt}
              title={new Date(lastAt).toLocaleString()}
            >
              {chatTime(lastAt)}
            </time>
          )}
          <span className="friends__marks">
            {muted && (
              <span
                className="friends__pin"
                role="img"
                aria-label={t("muted")}
                title={t("muted")}
              >
                <BellSlashIcon size={12} />
              </span>
            )}
            {pinned && (
              <span
                className="friends__pin"
                role="img"
                aria-label={t("pinned")}
                title={t("pinned")}
              >
                <PinIcon size={12} />
              </span>
            )}
            {unread && (
              <span
                className="friends__unread"
                role="img"
                aria-label={t("unread")}
                title={t("unread")}
              />
            )}
          </span>
        </span>
      )}
      {/* The website's security policy refuses pictures from other hosts. */}
      {!isWebsite && presence?.playing?.iconUrl && (
        <img
          className="friends__game-icon"
          src={iconImage(presence.playing.iconUrl, 32)}
          alt=""
          loading="lazy"
        />
      )}
    </>
  );
}

export function FriendsList({
  userId,
  friends,
  friendsStatus,
  groups,
  servers,
  activeId,
  lastMessages,
  presenceOf,
  onSelect,
  onSelectGroup,
  onSelectChannel,
  onOpenMessage,
  onGroupCreated,
  onChanged,
  onRetry,
  onRefresh,
}: Readonly<FriendsListProps>) {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("messapp");
  const unread = useUnreadPeers();
  const latest = useLatestMessages();
  const [pinned, setPinned] = useState(() => readPinned(userId));
  const muted = useMutedChats(userId);
  const navigate = useNavigate();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(
    null
  );
  const closeMenu = useCallback(() => setMenu(null), []);
  const gestures = useTouchGestures({
    onMenu: (id, x, y) => setMenu({ id, x, y }),
  });
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MessappProfile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [addingFriend, setAddingFriend] = useState(false);
  const [tab, setTab] = useState<Tab>("chats");
  const canReadChats = useE2eePhase() === "ready" && hasEncryptedChats;
  const searchRef = useRef<HTMLInputElement>(null);
  const tooltipId = useId();
  // The search shows in the app header and, on phones, the tabs above the nav dock.
  const [slots, setSlots] = useState<{
    search: HTMLElement | null;
    dock: HTMLElement | null;
  }>({ search: null, dock: null });
  useLayoutEffect(() => {
    setSlots({
      search: document.getElementById("header-search-slot"),
      dock: document.getElementById("nav-dock-slot"),
    });
  }, [mobileLayout]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const accepted = sortByRecency(
    friends.filter((f) => f.friendship.status === "accepted"),
    lastMessages
  );
  // Playing first, then online, then the rest; recency order holds inside each group.
  const playingNow = accepted.filter((f) => presenceOf(f.profile.id).playing);
  const onlineNow = accepted.filter(
    (f) => presenceOf(f.profile.id).online && !presenceOf(f.profile.id).playing
  );
  const offlineNow = accepted.filter((f) => !presenceOf(f.profile.id).online);

  const previewFor = (friend: FriendRow) => {
    const last = lastMessages.get(friend.profile.id);
    if (!last || last.cached) return undefined;

    let body = last.text && stripEffects(last.text);
    if (last.text === null) body = t("preview_encrypted");
    else if (last.text === "") body = t("preview_attachment");
    else if (klipyGif(last.text)) body = t("attach_gif");

    return last.mine ? t("preview_you", { text: body }) : (body ?? undefined);
  };
  const incoming = friends.filter(
    (f) =>
      f.friendship.status === "pending" && f.friendship.receiver_id === userId
  );
  const outgoing = friends.filter(
    (f) =>
      f.friendship.status === "pending" && f.friendship.sender_id === userId
  );

  // Friends with a conversation, newest first.
  const chats = pinnedFirst(
    accepted.filter((f) => lastMessages.has(f.profile.id)),
    pinned,
    (f) => f.profile.id
  );
  const groupChats = pinnedFirst(
    (groups ?? []).toSorted((a, b) =>
      (latest.get(b.id)?.createdAt ?? "").localeCompare(
        latest.get(a.id)?.createdAt ?? ""
      )
    ),
    pinned,
    (g) => g.id
  );
  const activeNow = [...playingNow, ...onlineNow];

  // Typing narrows your own chats at once; Enter or the button looks for new people.
  const filter = query.trim().toLowerCase();
  const matches = (text?: string | null) =>
    Boolean(text?.toLowerCase().includes(filter));
  const foundFriends = filter
    ? accepted.filter(
        ({ profile }) =>
          matches(shownName(profile)) || matches(profile.username)
      )
    : [];
  const foundGroups = filter
    ? groupChats.filter((g) => matches(groupTitle(g, userId, t("group"))))
    : [];

  // Which friend each room is with, for message results; read when a search starts.
  const [peerOfRoom, setPeerOfRoom] = useState<Map<string, string> | null>(
    null
  );
  const [peersFailed, setPeersFailed] = useState(false);
  const filtering = filter !== "";
  const loadPeers = useCallback(() => {
    setPeersFailed(false);
    fetchDmMembers()
      .then((members) =>
        setPeerOfRoom(
          new Map(
            [...dmPeerRooms(members, userId)].map(([peer, room]) => [
              room,
              peer,
            ])
          )
        )
      )
      .catch((err) => {
        logger.error("Failed to load chats for search", err);
        setPeersFailed(true);
      });
  }, [userId]);
  useEffect(() => {
    if (filtering) loadPeers();
  }, [filtering, loadPeers]);

  /** The chat a room belongs to, or null when it is with no current friend or group. */
  const chatOfRoom = (room: string) => {
    const group = groups?.find((g) => g.id === room);
    if (group) return { id: room, name: groupTitle(group, userId, t("group")) };
    const friend = accepted.find((f) => f.profile.id === peerOfRoom?.get(room));
    return friend
      ? { id: friend.profile.id, name: shownName(friend.profile) }
      : null;
  };
  const badges: Record<Tab, boolean> = {
    chats: chats.some((f) => unread.has(f.profile.id)),
    groups: (groups ?? []).some((g) => unread.has(g.id)),
    servers:
      servers.list?.channels.some(
        (channel) => servers.list && isUnreadIn(servers.list, channel)
      ) ?? false,
    friends: incoming.length > 0,
  };

  const friendRow = (friend: FriendRow, kind: string, inChats = false) => {
    const presence = presenceOf(friend.profile.id);
    return (
      <li
        key={friend.friendship.id}
        className={`friends__row friends__row--${kind}`}
        data-gesture-id={friend.profile.id}
        style={
          presence.playing
            ? ({
                "--glow": presence.playing.accent ?? "#e8c77d",
              } as React.CSSProperties)
            : undefined
        }
      >
        <button
          type="button"
          className={`friends__select ${
            activeId === friend.profile.id ? "friends__select--active" : ""
          }`}
          aria-current={activeId === friend.profile.id ? "true" : undefined}
          onClick={() => onSelect(friend)}
        >
          <PersonLabel
            profile={friend.profile}
            preview={previewFor(friend)}
            presence={presence}
            unread={unread.has(friend.profile.id)}
            previewFirst={inChats}
            lastAt={
              inChats
                ? lastMessages.get(friend.profile.id)?.createdAt
                : undefined
            }
            pinned={inChats && pinned.includes(friend.profile.id)}
            muted={inChats && muted.includes(friend.profile.id)}
          />
        </button>
      </li>
    );
  };

  const groupRow = (group: ChatGroup) => (
    <li key={group.id} className="friends__row" data-gesture-id={group.id}>
      <button
        type="button"
        className={`friends__select ${
          activeId === group.id ? "friends__select--active" : ""
        }`}
        aria-current={activeId === group.id ? "true" : undefined}
        onClick={() => onSelectGroup(group.id)}
      >
        <PersonLabel
          profile={groupProfile(group, userId, t("group"))}
          initials={groupInitials(group, userId)}
          preview={t(
            unread.has(group.id) ? "new_group_message" : "member_count",
            { count: group.members.length }
          )}
          unread={unread.has(group.id)}
          lastAt={latest.get(group.id)?.createdAt}
          pinned={pinned.includes(group.id)}
          muted={muted.includes(group.id)}
        />
      </button>
    </li>
  );

  // Each action refreshes the list; failures map to one of two calm messages, never raw SDK text.
  // `key` names the row so only its buttons lock while the request is in flight.
  const run = async (key: string, action: () => Promise<unknown>) => {
    if (busyKey) return;

    setBusyKey(key);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    } finally {
      setBusyKey(null);
    }
  };

  const refresh = async () => {
    setError(null);
    try {
      await onRefresh();
    } catch (err) {
      logger.error("Failed to refresh the chat list", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  const clearSearch = () => {
    setQuery("");
    setResults([]);
    setSearched(false);
  };

  const search = async () => {
    setError(null);

    const trimmed = query.trim();
    if (!trimmed) return;

    try {
      const found = await searchProfiles(trimmed);
      setResults(found.filter((p) => p.id !== userId));
      setSearched(true);
    } catch (err) {
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  };

  const acceptButton = ({ friendship, profile }: FriendRow) => (
    <Button
      theme="outline"
      disabled={busyKey !== null}
      aria-label={t("accept_named", { name: profile.username })}
      onClick={() =>
        run(friendship.id, () => acceptFriendRequest(friendship.id))
      }
    >
      <CheckIcon size={16} />
      {t("accept")}
    </Button>
  );

  const foundPerson = (profile: MessappProfile) => {
    const row = friends.find((f) => f.profile.id === profile.id);
    let action = (
      <Button
        theme="outline"
        disabled={busyKey !== null}
        aria-label={t("add_named", { name: profile.username })}
        onClick={() =>
          run(`add-${profile.id}`, () => sendFriendRequest(userId, profile.id))
        }
      >
        {t("add_friend")}
      </Button>
    );
    if (row && incoming.includes(row)) action = acceptButton(row);
    else if (row) {
      action = (
        <span className="friends__tag">
          {t(outgoing.includes(row) ? "request_sent" : "already_added")}
        </span>
      );
    }
    return (
      <li key={profile.id} className="friends__row">
        {/* Usernames can repeat; the tag tells two people apart. */}
        <PersonLabel
          profile={profile}
          preview={profile.unique_tag ?? undefined}
        />
        {action}
      </li>
    );
  };
  // Chats and friends both wait on the friends list.
  const status =
    accepted.length === 0 && friendsStatus === "loading" ? (
      <SkeletonRows
        label={t("loading_friends")}
        count={6}
        iconSize={32}
        iconRadius="50%"
      />
    ) : accepted.length === 0 && friendsStatus === "error" ? (
      <div className="friends__retry" role="alert">
        <p className="friends__error">{t("network_error")}</p>
        <Button theme="outline" onClick={() => void onRetry()}>
          {t("retry")}
        </Button>
      </div>
    ) : null;

  const tabs = (
    <div
      className={mobileLayout ? "friends__tab-pill" : "friends__tabs"}
      role="tablist"
    >
      {TABS.map(({ key, Icon }) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={tab === key}
          // Android's Back returns to the first tab through this (use-android-back.ts).
          data-first-tab={(key === "chats" && tab !== "chats") || undefined}
          aria-label={
            badges[key]
              ? `${t(key)}, ${t(key === "friends" ? "requests" : "unread")}`
              : t(key)
          }
          data-tooltip-id={tooltipId}
          data-tooltip-content={t(key)}
          className={cn(
            mobileLayout ? "friends__tab-pill-tab" : "friends__tab",
            {
              "friends__tab-pill-tab--active": mobileLayout && tab === key,
              "friends__tab--active": !mobileLayout && tab === key,
            }
          )}
          onClick={() => {
            // Search results cover every tab, so picking one leaves the search.
            clearSearch();
            setTab(key);
          }}
        >
          <Icon size={18} />
          {badges[key] && (
            <span
              className={
                mobileLayout ? "friends__tab-pill-dot" : "friends__tab-dot"
              }
            />
          )}
        </button>
      ))}
    </div>
  );

  return (
    <aside className="friends__list">
      {slots.search &&
        createPortal(
          <form
            className="header__search friends__search"
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}
          >
            <input
              ref={searchRef}
              type="text"
              className="header__search-input"
              placeholder={t("search_placeholder")}
              aria-keyshortcuts="Control+K"
              aria-label={t("search_placeholder")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setSearched(false);
                setResults([]);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") clearSearch();
              }}
            />
            {query && (
              <button
                type="button"
                className="header__action-button"
                aria-label={t("clear_search")}
                onClick={() => {
                  clearSearch();
                  searchRef.current?.focus();
                }}
              >
                <XIcon />
              </button>
            )}
            <StatusMenu />
          </form>,
          slots.search
        )}

      {mobileLayout ? slots.dock && createPortal(tabs, slots.dock) : tabs}
      {!mobileLayout && <Tooltip id={tooltipId} place="bottom" />}

      {/* Only this part scrolls, so search stays in reach in a long list. */}
      <div className="friends__scroll" {...gestures}>
        <PullToRefresh onRefresh={refresh} />
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}

        {filter && (
          <>
            {foundFriends.length + foundGroups.length > 0 && (
              <ul className="friends__group">
                {foundFriends.map((friend) => friendRow(friend, "chat", true))}
                {foundGroups.map(groupRow)}
              </ul>
            )}
            {canReadChats && !peerOfRoom && peersFailed && (
              <div className="friends__retry" role="alert">
                <p className="friends__error">{t("network_error")}</p>
                <Button theme="outline" onClick={loadPeers}>
                  {t("retry")}
                </Button>
              </div>
            )}
            {canReadChats && peerOfRoom && (
              <MessageHits
                userId={userId}
                query={query}
                labelOf={({ room }) => chatOfRoom(room)?.name ?? null}
                onOpen={({ room, id }) => {
                  const chat = chatOfRoom(room);
                  if (chat) onOpenMessage(chat.id, id);
                }}
              />
            )}
            {!searched && (
              <button
                type="button"
                className="friends__new-group"
                onClick={() => void search()}
              >
                <SearchIcon size={14} />
                {t("find_people", { query: query.trim() })}
              </button>
            )}
          </>
        )}

        {searched && results.length === 0 && (
          <p className="friends__empty">{t("no_results")}</p>
        )}

        {results.length > 0 && (
          <>
            <h3 className="friends__heading">{t("search_results")}</h3>
            <ul className="friends__group">{results.map(foundPerson)}</ul>
          </>
        )}

        {!filter && (
          <ActiveFriends
            friends={activeNow}
            presenceOf={presenceOf}
            isCompact
            onSelect={onSelect}
          />
        )}

        {!filter && tab === "chats" && (
          <div className="friends__tab-panel" role="tabpanel">
            {status}
            {friendsStatus === "ready" && chats.length === 0 && (
              <p className="friends__empty">{t("no_chats")}</p>
            )}
            {chats.length > 0 && (
              <ul className="friends__group">
                {chats.map((friend) => friendRow(friend, "chat", true))}
              </ul>
            )}
          </div>
        )}

        {!filter && tab === "groups" && (
          <div className="friends__tab-panel" role="tabpanel">
            <div className="friends__list-head">
              <h3 className="friends__heading">{t("groups")}</h3>
              {/* Groups are always encrypted, so this PC must be set up first. */}
              {canReadChats && accepted.length > 0 && (
                <button
                  type="button"
                  className="friends__menu"
                  aria-label={t("new_group")}
                  title={t("new_group")}
                  onClick={() => setCreatingGroup(true)}
                >
                  <PlusIcon size={18} />
                </button>
              )}
            </div>
            {!groups?.length && (
              <p className="friends__empty">{t("no_groups")}</p>
            )}
            {groups && groups.length > 0 && (
              <ul className="friends__group">{groupChats.map(groupRow)}</ul>
            )}
          </div>
        )}

        {!filter && tab === "servers" && (
          <ServersPanel
            userId={userId}
            servers={servers}
            activeId={activeId}
            onSelectChannel={onSelectChannel}
          />
        )}

        {!filter && tab === "friends" && (
          <div className="friends__tab-panel" role="tabpanel">
            <div className="friends__list-head">
              <h3 className="friends__heading">{t("friends")}</h3>
              <button
                type="button"
                className="friends__menu"
                aria-label={t("add_a_friend")}
                title={t("add_a_friend")}
                onClick={() => {
                  setError(null);
                  setAddingFriend(true);
                }}
              >
                <PersonAddIcon size={18} />
              </button>
            </div>
            {incoming.length > 0 && (
              <>
                <h3 className="friends__heading">{t("requests")}</h3>
                <ul className="friends__group">
                  {incoming.map((friend) => {
                    const { friendship, profile } = friend;
                    return (
                      <li key={friendship.id} className="friends__row">
                        <PersonLabel profile={profile} />
                        {acceptButton(friend)}
                        <Button
                          theme="outline"
                          title={t("decline")}
                          disabled={busyKey !== null}
                          aria-label={t("decline_named", {
                            name: profile.username,
                          })}
                          onClick={() =>
                            run(friendship.id, () =>
                              removeFriendship(friendship.id)
                            )
                          }
                        >
                          <XIcon size={16} />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            {status}
            {accepted.length === 0 && friendsStatus === "ready" && (
              <p className="friends__empty">{t("no_friends")}</p>
            )}
            {(
              [
                ["playing_now", playingNow],
                ["online", onlineNow],
                ["offline", offlineNow],
              ] as const
            ).map(
              ([group, members]) =>
                members.length > 0 && (
                  <section key={group} className="friends__section">
                    <h3 className="friends__heading">
                      {t(group)}
                      <span className="friends__count">{members.length}</span>
                    </h3>
                    <ul className="friends__group">
                      {members.map((friend) => friendRow(friend, group))}
                    </ul>
                  </section>
                )
            )}

            {outgoing.length > 0 && (
              <>
                <h3 className="friends__heading">{t("sent")}</h3>
                <ul className="friends__group">
                  {outgoing.map(({ friendship, profile }) => (
                    <li key={friendship.id} className="friends__row">
                      <PersonLabel profile={profile} />
                      <Button
                        theme="outline"
                        disabled={busyKey !== null}
                        aria-label={t("cancel_named", {
                          name: profile.username,
                        })}
                        onClick={() =>
                          run(friendship.id, () =>
                            removeFriendship(friendship.id)
                          )
                        }
                      >
                        {t("cancel")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>

      {menu && (
        <ContextMenu
          visible
          position={menu}
          onClose={closeMenu}
          items={[
            // The menu also opens on groups, which have no profile. The website has no profile page.
            ...(!isWebsite && accepted.some((f) => f.profile.id === menu.id)
              ? [
                  {
                    id: "profile",
                    label: t("user_profile:see_profile"),
                    icon: <PersonIcon size={16} />,
                    onClick: () => navigate(`/profile/${menu.id}`),
                  },
                ]
              : []),
            {
              id: "pin",
              label: t(pinned.includes(menu.id) ? "unpin_chat" : "pin_chat"),
              icon: <PinIcon size={16} />,
              onClick: () => setPinned(togglePinned(userId, menu.id)),
            },
            {
              id: "mute",
              label: t(muted.includes(menu.id) ? "unmute_chat" : "mute_chat"),
              icon: muted.includes(menu.id) ? (
                <BellIcon size={16} />
              ) : (
                <BellSlashIcon size={16} />
              ),
              onClick: () => toggleMuted(userId, menu.id),
            },
            ...(latest.has(menu.id)
              ? [
                  unread.has(menu.id)
                    ? {
                        id: "read",
                        label: t("mark_read"),
                        icon: <CheckIcon size={16} />,
                        onClick: () => markRead(menu.id),
                      }
                    : {
                        id: "unread",
                        label: t("mark_unread"),
                        icon: <DotFillIcon size={16} />,
                        onClick: () => markUnread(menu.id),
                      },
                ]
              : []),
          ]}
        />
      )}

      {addingFriend && (
        <AddFriendModal
          userId={userId}
          actionError={error}
          renderPerson={foundPerson}
          onClose={() => setAddingFriend(false)}
        />
      )}
      {hasEncryptedChats && (
        <NewGroupModal
          visible={creatingGroup}
          friends={accepted.map((f) => f.profile)}
          onClose={() => setCreatingGroup(false)}
          onCreated={onGroupCreated}
        />
      )}
    </aside>
  );
}
