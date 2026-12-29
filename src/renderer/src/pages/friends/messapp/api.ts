import { useSyncExternalStore } from "react";

import { themeRow, type ChatLook } from "./chat-look-core";
import { logger } from "@renderer/logger";

import { messapp } from "./client";
import { chatFiles } from "./file-cache";
import { disablePush } from "./push";
import { fetchChimaeraProfiles } from "./profile";
import { applyChimaeraProfile, type ChimaeraProfile } from "./profile-merge";
import { unwrapPrivateKey } from "./crypto";
import { createKeyring, type DmKeyring } from "./dm-crypto";
import type { DmMember } from "./recency";
import { pairRooms } from "./dm-rooms-core";
import { shareInFlight } from "./in-flight-core";
import { parseMessageChange, parseMessageInsert } from "./realtime-core";
import { parseChannelEvent, type ChannelEvent } from "./servers-core";
import type { MessageReaction } from "./reactions-core";
import { reportRow, type ReportReason, type ReportTarget } from "./report-core";

export interface MessappProfile {
  id: string;
  username: string;
  unique_tag: string | null;
  public_key: string | null;
  /** Chimaera-only profile fields, filled by withChimaeraProfiles. */
  avatar_url?: string | null;
  status_text?: string | null;
  display_name?: string | null;
  bio?: string | null;
  banner_url?: string | null;
}

export interface Friendship {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
}

export interface FriendRow {
  friendship: Friendship;
  profile: MessappProfile;
}

export interface GroupMember {
  profile: MessappProfile;
  role: "admin" | "member";
}

export interface ChatGroup {
  /** Also its room id. */
  id: string;
  name: string | null;
  photo_url: string | null;
  members: GroupMember[];
}

export interface DmMessage {
  id: string;
  profile_id: string;
  content: string;
  created_at: string;
  is_spoiler: boolean;
  origin: string;
  is_edited: boolean | null;
  reply_to_message_id: string | null;
  expires_at: string | null;
  /** Set on the new format: the server only holds a placeholder, the text is in Rust. */
  sender_device?: string | null;
  /** Absent on a row that was just inserted: nobody can have reacted yet. */
  message_reactions?: MessageReaction[];
}

/** Chimaera's own slice of a DM; MESSAPP tags what it sends as 'messapp'. */
export const ORIGIN = "chimaera";
const MESSAGE_COLUMNS =
  "id, profile_id, content, created_at, is_spoiler, origin, is_edited, reply_to_message_id, expires_at";
const MESSAGE_WITH_REACTIONS = `${MESSAGE_COLUMNS}, message_reactions(profile_id, emoji)`;

const PROFILE_COLUMNS = "id, username, unique_tag, public_key";

export const orThrow = <T>({
  data,
  error,
}: {
  data: T | null;
  error: { message: string } | null;
}) => {
  if (error) throw new Error(error.message);
  return data as T;
};

export const signIn = async (email: string, password: string) => {
  const { error } = await messapp.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
};

// The on_auth_user_created trigger copies `username` into profiles.
export const signUp = async (
  email: string,
  password: string,
  username: string
) => {
  const { data, error } = await messapp.auth.signUp({
    email,
    password,
    options: { data: { username } },
  });
  if (error) throw new Error(error.message);

  return { needsConfirmation: !data.session };
};

/** Same as the project's own limit. */
export const MIN_PASSWORD_LENGTH = 6;

/** Emails a link. It opens the Messapp website, where the new password is set. */
export const sendPasswordReset = async (email: string) => {
  const { error } = await messapp.auth.resetPasswordForEmail(email);
  if (error) throw new Error(error.message);
};

/** Signs in again, so an unlocked PC alone can't change or delete the account. */
export const provePassword = async (password: string) => {
  const { data } = await messapp.auth.getSession();
  const email = data.session?.user.email;
  if (!email) throw new Error("Not signed in");
  await signIn(email, password);
};

export const changePassword = async (current: string, next: string) => {
  await provePassword(current);
  const { error } = await messapp.auth.updateUser({ password: next });
  if (error) throw new Error(error.message);
};

// supabase-js returns its error instead of throwing, and offline the session stays.
export const signOut = async () => {
  await disablePush();
  const { error } = await messapp.auth.signOut();
  if (error) throw error;
  chatFiles.clear();
};

// A missing or failing profile table must not hide people; they just show bare.
const withChimaeraProfiles = async (
  profiles: MessappProfile[]
): Promise<MessappProfile[]> => {
  const overrides = await fetchChimaeraProfiles(
    profiles.map((p) => p.id)
  ).catch((err) => {
    logger.error("Failed to load Chimaera profiles", err);
    return new Map<string, ChimaeraProfile>();
  });
  return profiles.map((p) => applyChimaeraProfile(p, overrides.get(p.id)));
};

// Kept from the last friends load, so the inbox can stay quiet about them in groups too.
let blockedIds: ReadonlySet<string> = new Set();
let blocksLoaded = false;
const blockListeners = new Set<() => void>();
const keepBlocked = (ids: ReadonlySet<string>) => {
  blockedIds = ids;
  blockListeners.forEach((listener) => listener());
};
// The next account on this device has its own list.
messapp.auth.onAuthStateChange((event) => {
  if (event !== "SIGNED_OUT") return;
  blocksLoaded = false;
  keepBlocked(new Set());
});
// Counts my blocks and unblocks, so a list read before one is not kept.
let blockChanges = 0;
export const isBlocked = (id: string) => blockedIds.has(id);
export const blockedList = () => [...blockedIds];

const subscribeToBlocks = (listener: () => void) => {
  blockListeners.add(listener);
  return () => {
    blockListeners.delete(listener);
  };
};

/** Whom I blocked, or null until the server has said. */
export const useBlockedIds = () =>
  useSyncExternalStore(subscribeToBlocks, () =>
    blocksLoaded ? blockedIds : null
  );

/** Whom I blocked. The table also shows who blocked me; the app never tells that. */
export const fetchBlockedIds = async (
  myId: string
): Promise<ReadonlySet<string>> => {
  const before = blockChanges;
  const rows = orThrow<{ blocked_id: string }[]>(
    await messapp
      .from("user_relationships")
      .select("blocked_id")
      .eq("blocker_id", myId)
  );
  if (before !== blockChanges) return fetchBlockedIds(myId);
  blocksLoaded = true;
  keepBlocked(new Set(rows.map((row) => row.blocked_id)));
  return blockedIds;
};

/** Everyone I blocked. A person whose profile I may no longer read has an empty name. */
export const fetchBlockedPeople = async (
  myId: string
): Promise<MessappProfile[]> => {
  const ids = [...(await fetchBlockedIds(myId))];
  if (!ids.length) return [];
  const byId = new Map((await fetchProfiles(ids)).map((p) => [p.id, p]));
  return ids.map(
    (id) =>
      byId.get(id) ?? { id, username: "", unique_tag: null, public_key: null }
  );
};

/** The server then refuses direct messages both ways. The friendship stays, for an unblock. */
export const blockUser = async (myId: string, targetId: string) => {
  orThrow(
    await messapp
      .from("user_relationships")
      .upsert(
        { blocker_id: myId, blocked_id: targetId },
        { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true }
      )
  );
  blockChanges += 1;
  keepBlocked(new Set([...blockedIds, targetId]));
};

export const unblockUser = async (myId: string, targetId: string) => {
  orThrow(
    await messapp
      .from("user_relationships")
      .delete()
      .match({ blocker_id: myId, blocked_id: targetId })
  );
  blockChanges += 1;
  keepBlocked(new Set([...blockedIds].filter((id) => id !== targetId)));
};

/** Who may reach me. The server enforces both. */
export interface ReachSettings {
  allow_dms: boolean;
  allow_friend_requests: boolean;
}

export const fetchReachSettings = async (myId: string) => {
  const row = orThrow<Record<keyof ReachSettings, boolean | null>>(
    await messapp
      .from("profiles")
      .select("allow_dms, allow_friend_requests")
      .eq("id", myId)
      .single()
  );
  // Never set reads as allowed on the server too.
  return {
    allow_dms: row.allow_dms ?? true,
    allow_friend_requests: row.allow_friend_requests ?? true,
  };
};

// Asks for the row back: an update that matched nothing is not an error by itself.
export const saveReachSettings = async (
  myId: string,
  change: Partial<ReachSettings>
) =>
  orThrow(
    await messapp
      .from("profiles")
      .update(change)
      .eq("id", myId)
      .select("id")
      .single()
  );

/** False when the same report is already waiting for a moderator. */
export const sendReport = async (
  myId: string,
  target: ReportTarget,
  reason: ReportReason,
  details: string
) => {
  const { error } = await messapp
    .from("content_reports")
    .insert(reportRow(myId, target, reason, details));
  if (error?.code === "23505") return false;
  if (error) throw new Error(error.message);
  return true;
};

// Blocked people are left out here, so no list, badge or picker shows them.
// The nav dock, the Friends tab and Home all ask at sign-in; one request serves them.
export const fetchFriends = shareInFlight(
  async (myId: string): Promise<FriendRow[]> => {
    const otherId = (f: Friendship) =>
      f.sender_id === myId ? f.receiver_id : f.sender_id;

    const [rows] = await Promise.all([
      messapp.from("friendships").select("id, sender_id, receiver_id, status"),
      fetchBlockedIds(myId),
    ]);
    const friendships = orThrow<Friendship[]>(rows);
    if (!friendships.length) return [];

    const profiles = orThrow<MessappProfile[]>(
      await messapp
        .from("profiles")
        .select(PROFILE_COLUMNS)
        .in("id", [...new Set(friendships.map(otherId))])
    );
    const byId = new Map(
      (await withChimaeraProfiles(profiles)).map((p) => [p.id, p])
    );

    return friendships.flatMap((friendship) => {
      const profile = byId.get(otherId(friendship));
      // Checked last: a block made during this load counts too.
      return profile && !isBlocked(profile.id) ? [{ friendship, profile }] : [];
    });
  },
  (myId) => myId
);

export const searchProfiles = async (query: string) =>
  withChimaeraProfiles(
    orThrow<MessappProfile[]>(
      await messapp.rpc("search_profiles_for_friend", { search_query: query })
    )
  );

export const sendFriendRequest = async (myId: string, targetId: string) =>
  orThrow(
    await messapp
      .from("friendships")
      .insert({ sender_id: myId, receiver_id: targetId })
  );

export const acceptFriendRequest = async (friendshipId: string) =>
  orThrow(
    await messapp
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", friendshipId)
  );

export const removeFriendship = async (friendshipId: string) =>
  orThrow(await messapp.from("friendships").delete().eq("id", friendshipId));

/* A pair's room never changes, so opening a chat skips the create_or_get_dm round
   trip once the room is known: seeded from fetchDmMembers, filled by the RPC.
   Keyed by the signed-in user so another account never reuses these rooms. */
const ROOMS_KEY = "messapp-dm-rooms";
const readRooms = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(ROOMS_KEY) ?? "{}");
    return new Map<string, string>(Object.entries(saved));
  } catch {
    // Storage off or damaged: the server says which room it is, as before.
    return new Map<string, string>();
  }
};
const knownRooms = readRooms();
/** Kept between sessions, ids only, so the first open of a chat is quick too. */
const rememberRoom = (key: string, room: string) => {
  if (knownRooms.get(key) === room) return;
  knownRooms.set(key, room);
  try {
    localStorage.setItem(
      ROOMS_KEY,
      JSON.stringify(Object.fromEntries(knownRooms))
    );
  } catch {
    // Storage off: only the next session's first open is slower.
  }
};
const signedInUserId = async () =>
  (await messapp.auth.getSession()).data.session?.user.id ?? "";

export const openDm = async (peerId: string) => {
  const key = `${await signedInUserId()}:${peerId}`;
  const known = knownRooms.get(key);
  if (known) return known;
  const room = orThrow<{ id: string }>(
    await messapp.rpc("create_or_get_dm", { peer_id: peerId })
  ).id;
  rememberRoom(key, room);
  return room;
};

export const MESSAGE_PAGE_SIZE = 100;

/** One page of history, oldest first. `before` pages back from a message's created_at. */
export const fetchMessages = async (roomId: string, before?: string) => {
  let query = messapp
    .from("messages")
    .select(MESSAGE_WITH_REACTIONS)
    .eq("dm_room_id", roomId)
    .eq("origin", ORIGIN)
    .eq("is_deleted", false);
  if (before) query = query.lt("created_at", before);

  const rows = orThrow<DmMessage[]>(
    await query
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE)
  );

  return rows.toReversed();
};

/** Postgres refused a row because its id is already there. */
export const isDuplicate = (error: { code?: string } | null) =>
  error?.code === "23505";

export const sendMessage = async (
  myId: string,
  roomId: string,
  content: string,
  isSpoiler = false,
  replyToId: string | null = null,
  /** When it disappears, milliseconds since the Unix epoch. */
  expiresAt?: number,
  /** The same for another try, so the message is never posted twice. */
  id: string = crypto.randomUUID()
) => {
  const result = await messapp
    .from("messages")
    .insert({
      id,
      profile_id: myId,
      dm_room_id: roomId,
      content,
      is_encrypted: true,
      is_spoiler: isSpoiler,
      origin: ORIGIN,
      reply_to_message_id: replyToId,
      expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
    })
    .select(MESSAGE_COLUMNS)
    .single();
  // An earlier try arrived and only its answer was lost.
  if (isDuplicate(result.error)) {
    return orThrow<DmMessage>(
      await messapp
        .from("messages")
        .select(MESSAGE_COLUMNS)
        .eq("id", id)
        .single()
    );
  }
  return orThrow<DmMessage>(result);
};

/* RLS lets only the author edit or delete. A row it refuses comes back as no
   rows rather than an error, so both calls check that something changed. */
export const changedOrThrow = (rows: { id: string }[]) => {
  if (!rows.length) throw new Error("Message was not changed");
};

export const updateMessage = async (id: string, content: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp
        .from("messages")
        .update({
          content,
          is_encrypted: true,
          is_edited: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .select("id")
    )
  );

/** Removes the message for everyone; its attachment rows and reactions go with it. */
export const deleteMessage = async (id: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp.from("messages").delete().eq("id", id).select("id")
    )
  );

/** Sets my one reaction on a message, or clears it with null. */
export const setReaction = async (
  myId: string,
  messageId: string,
  emoji: string | null
) => {
  // Replaced by delete and insert, as MESSAPP does: there is no update policy on reactions.
  orThrow(
    await messapp
      .from("message_reactions")
      .delete()
      .match({ message_id: messageId, profile_id: myId })
  );
  if (!emoji) return;
  orThrow(
    await messapp
      .from("message_reactions")
      .insert({ message_id: messageId, profile_id: myId, emoji })
  );
};

/** My group rooms, newest first; null while the server has no group support yet. */
const fetchGroupRooms = async () => {
  const result = await messapp
    .from("dm_rooms")
    .select("id, name, photo_url")
    .eq("is_group", true)
    .order("created_at", { ascending: false });
  // Undefined column: the groups migration isn't deployed, and DMs must still work.
  if (result.error?.code === "42703") return null;
  return orThrow<Omit<ChatGroup, "members">[]>(result);
};

/** RLS leaves out people with no tie to me, such as a stranger who left the group. */
// The ids go in the address, which has a length limit.
const PROFILES_PER_REQUEST = 100;

export const fetchProfiles = async (ids: string[]) => {
  const requests: Promise<MessappProfile[]>[] = [];
  for (let i = 0; i < ids.length; i += PROFILES_PER_REQUEST) {
    const some = ids.slice(i, i + PROFILES_PER_REQUEST);
    requests.push(
      (async () =>
        withChimaeraProfiles(
          orThrow<MessappProfile[]>(
            await messapp
              .from("profiles")
              .select(PROFILE_COLUMNS)
              .in("id", some)
          )
        ))()
    );
  }
  return (await Promise.all(requests)).flat();
};

/** `userId` only keeps accounts apart: a request still out for the last one is not shared. */
export const fetchGroups = shareInFlight(
  async (_userId: string): Promise<ChatGroup[] | null> => {
    const rooms = await fetchGroupRooms();
    if (!rooms?.length) return rooms && [];

    const rows = orThrow<(DmMember & { role: GroupMember["role"] })[]>(
      await messapp
        .from("dm_members")
        .select("dm_room_id, profile_id, role")
        .in(
          "dm_room_id",
          rooms.map((room) => room.id)
        )
        .order("added_at")
    );
    const profiles = await fetchProfiles([
      ...new Set(rows.map((row) => row.profile_id)),
    ]);
    const byId = new Map(profiles.map((p) => [p.id, p]));

    return rooms.map((room) => ({
      ...room,
      members: rows.flatMap((row) => {
        const profile = byId.get(row.profile_id);
        return profile && row.dm_room_id === room.id
          ? [{ profile, role: row.role }]
          : [];
      }),
    }));
  },
  (userId) => userId
);

/** One-to-one rooms the signed-in user belongs to, with every member; RLS hides other
 * people's rooms. Groups are left out: one with two people would pass for their DM. */
export const fetchDmMembers = shareInFlight(async () => {
  const [rows, groups] = await Promise.all([
    messapp.from("dm_members").select("dm_room_id, profile_id"),
    fetchGroupRooms(),
  ]);
  const groupIds = new Set(groups?.map((group) => group.id));
  const members = orThrow<DmMember[]>(rows).filter(
    (member) => !groupIds.has(member.dm_room_id)
  );
  const userId = await signedInUserId();
  if (userId) {
    const rooms = new Set(members.map((member) => member.dm_room_id));
    for (const [peer, room] of pairRooms(members, userId)) {
      const known = knownRooms.get(`${userId}:${peer}`);
      // A remembered room the server no longer has gives way.
      if (!known || !rooms.has(known)) rememberRoom(`${userId}:${peer}`, room);
    }
  }
  return members;
});

export const fetchLastMessage = shareInFlight(
  async (roomId: string, exceptFrom: string[] = []) =>
    orThrow<DmMessage[]>(
      await messapp
        .from("messages")
        .select(`${MESSAGE_COLUMNS}, sender_device`)
        .eq("dm_room_id", roomId)
        .eq("origin", ORIGIN)
        .eq("is_deleted", false)
        .notIn("profile_id", exceptFrom)
        .order("created_at", { ascending: false })
        .limit(1)
    )[0] ?? null,
  (roomId, exceptFrom = []) => [roomId, ...exceptFrom].join()
);

/** One Chimaera message by id, or null when it is another app's, deleted, or hidden by RLS. */
export const fetchMessageById = async (id: string) =>
  orThrow<(DmMessage & { dm_room_id: string })[]>(
    await messapp
      .from("messages")
      .select(`${MESSAGE_WITH_REACTIONS}, dm_room_id`)
      .eq("id", id)
      .eq("origin", ORIGIN)
      .eq("is_deleted", false)
      .limit(1)
  )[0] ?? null;

/** When each member last read the room. MESSAPP keeps its read marks in the same rows. */
export const fetchReads = async (roomId: string) =>
  orThrow<{ profile_id: string; last_read_at: string }[]>(
    await messapp
      .from("dm_reads")
      .select("profile_id, last_read_at")
      .eq("dm_room_id", roomId)
  );

/** Server time of the room's newest messages, by id. Encrypted lines only carry a device's own clock. */
export const fetchMessageTimes = async (roomId: string) =>
  orThrow<{ id: string; created_at: string }[]>(
    await messapp
      .from("messages")
      .select("id, created_at")
      .eq("dm_room_id", roomId)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE)
  );

export const writeRead = async (myId: string, roomId: string, at: string) => {
  const { error } = await messapp
    .from("dm_reads")
    .upsert(
      { profile_id: myId, dm_room_id: roomId, last_read_at: at },
      { onConflict: "profile_id,dm_room_id" }
    );
  if (error) throw error;
};

/* Live updates come from MESSAPP's broadcast triggers (20261103155000), not
   postgres_changes: any postgres_changes subscriber keeps Realtime polling the
   WAL, which drains the project's Disk IO budget. Broadcasts carry ids only. */
const onInsert =
  (handle: (message: DmMessage & { dm_room_id: string }) => void) =>
  ({ payload }: { payload: unknown }) => {
    const insert = parseMessageInsert(payload);
    if (!insert) return;
    fetchMessageById(insert.id)
      .then((message) => {
        if (message) handle(message);
      })
      .catch((err) => logger.error("Failed to fetch new DM", err));
  };

export const subscribeToRoom = (
  roomId: string,
  onMessage: (message: DmMessage) => void,
  onStatus: (connected: boolean) => void,
  onTyping: (userId: string) => void,
  /** An edit or a reaction (`deleted` false, refetch it), or a delete. */
  onChange: (id: string, deleted: boolean) => void,
  onRead: (profileId: string, at: string) => void
) => {
  let typingReady = false;

  const messages = messapp
    .channel(`room:${roomId}`, { config: { private: true } })
    .on("broadcast", { event: "messages" }, onInsert(onMessage))
    .on("broadcast", { event: "messages" }, ({ payload }) => {
      const change = parseMessageChange(payload);
      if (change) onChange(change.id, change.deleted);
    })
    .on("broadcast", { event: "message_reactions" }, ({ payload }) => {
      if (typeof payload?.message_id === "string") {
        onChange(payload.message_id, false);
      }
    })
    .on("broadcast", { event: "dm_reads" }, ({ payload }) => {
      if (
        typeof payload?.profile_id === "string" &&
        typeof payload.last_read_at === "string"
      ) {
        onRead(payload.profile_id, payload.last_read_at);
      }
    })
    .subscribe((status) => onStatus(status === "SUBSCRIBED"));

  // Typing stays on its own channel so MESSAPP's room topic never sees it; nothing is stored.
  const typing = messapp
    .channel(`chimaera-dm-${roomId}`)
    .on("broadcast", { event: "typing" }, ({ payload }) => {
      if (typeof payload?.userId === "string") onTyping(payload.userId);
    })
    .subscribe((status) => {
      typingReady = status === "SUBSCRIBED";
    });

  return {
    // Before the channel is joined a send would fall back to REST, so skip it.
    sendTyping: (userId: string) => {
      if (!typingReady) return;
      void typing.send({
        type: "broadcast",
        event: "typing",
        payload: { userId },
      });
    },
    close: () => {
      void messapp.removeChannel(messages);
      void messapp.removeChannel(typing);
    },
  };
};

/** `chat_groups` is a change of members, name or photo; the other two are new encrypted content. */
const CHAT_EVENTS = [
  "chat_envelopes",
  "chat_group_messages",
  "chat_groups",
] as const;
export type ChatEvent = (typeof CHAT_EVENTS)[number];

const chatListeners = new Set<(event: ChatEvent) => void>();

/** New-format chat events arrive on the inbox's `user:` channel. realtime-js keeps one
 * channel per topic, so other listeners share it instead of joining it a second time. */
export const onChatEvent = (listener: (event: ChatEvent) => void) => {
  chatListeners.add(listener);
  return () => {
    chatListeners.delete(listener);
  };
};

const friendListeners = new Set<() => void>();

/** A friend request was sent, answered or taken back, or someone was blocked. */
export const onFriendsChange = (listener: () => void) => {
  friendListeners.add(listener);
  return () => {
    friendListeners.delete(listener);
  };
};

interface RoomLook {
  id: string;
  theme_id: string | null;
  theme_color: string | null;
  wallpaper: string | null;
}

const lookListeners = new Set<(room: RoomLook) => void>();

/** Someone changed a chat's colors or wallpaper; also from the inbox's `user:` channel. */
export const onRoomLook = (listener: (room: RoomLook) => void) => {
  lookListeners.add(listener);
  return () => {
    lookListeners.delete(listener);
  };
};

const serverListeners = new Set<(message: ChannelEvent | null) => void>();

/**
 * A new message in one of my servers' channels, or null when a server or its channels changed.
 * Also from the inbox's `user:` channel.
 */
export const onServerEvent = (
  listener: (message: ChannelEvent | null) => void
) => {
  serverListeners.add(listener);
  return () => {
    serverListeners.delete(listener);
  };
};

export const fetchLook = async (roomId: string) =>
  orThrow<RoomLook>(
    await messapp
      .from("dm_rooms")
      .select("id, theme_id, theme_color, wallpaper")
      .eq("id", roomId)
      .single()
  );

/** Writes only what changed: this app can't show every Messapp wallpaper, so it must not replace one unasked. */
export const saveLook = async (roomId: string, change: Partial<ChatLook>) => {
  // Selected back: an update the server's rules filter out is not an error by itself.
  const { error } = await messapp
    .from("dm_rooms")
    .update({
      ...(change.themeId && themeRow(change.themeId)),
      ...(change.wallpaper && { wallpaper: change.wallpaper }),
    })
    .eq("id", roomId)
    .select("id")
    .single();
  if (error) throw error;
};

/**
 * Every new Chimaera message in any of my rooms, for unread tracking, and every new message in
 * a channel I can see, threads included.
 */
export const subscribeToInbox = (
  userId: string,
  onMessage: (message: DmMessage & { dm_room_id: string }) => void,
  onChannelMessage: (message: ChannelEvent) => void
) => {
  const channel = messapp
    .channel(`user:${userId}`, { config: { private: true } })
    .on("broadcast", { event: "dm_activity" }, onInsert(onMessage));
  for (const event of CHAT_EVENTS) {
    channel.on("broadcast", { event }, () => {
      for (const listener of chatListeners) listener(event);
    });
  }
  for (const event of ["friendships", "user_relationships"]) {
    channel.on("broadcast", { event }, () => {
      for (const listener of friendListeners) listener();
    });
  }
  channel.on("broadcast", { event: "dm_rooms" }, ({ payload }) => {
    if (typeof payload?.id !== "string") return;
    for (const listener of lookListeners) listener(payload as RoomLook);
  });
  channel.on("broadcast", { event: "channel_activity" }, ({ payload }) => {
    const threadId = payload?.thread_root_id ?? null;
    const message = parseChannelEvent(payload, threadId);
    if (!message || isBlocked(payload.profile_id)) return;
    onChannelMessage(message);
    // A thread's replies do not make the channel unread.
    if (threadId) return;
    for (const listener of serverListeners) listener(message);
  });
  for (const event of ["servers", "server_layout"]) {
    channel.on("broadcast", { event }, () => {
      for (const listener of serverListeners) listener(null);
    });
  }
  let joined = false;
  channel.subscribe((status) => {
    if (status !== "SUBSCRIBED") return;
    // Joined again after a lost connection: what was announced meanwhile is gone.
    if (joined) {
      for (const listener of serverListeners) listener(null);
      for (const listener of chatListeners) listener("chat_groups");
      for (const listener of friendListeners) listener();
    }
    joined = true;
  });

  return () => {
    void messapp.removeChannel(channel);
  };
};

/**
 * Opens the PIN-wrapped key backup. Read-only on purpose: a wrong or
 * regenerated key written back would lock users out of MESSAPP history.
 */
export const unlockKeyring = async (
  pin: string
): Promise<{ keyring: DmKeyring; privateJwk: string }> => {
  const secrets = orThrow<
    { encrypted_private_key: string | null; public_key: string | null }[]
  >(await messapp.rpc("get_my_profile_secrets"))[0];

  if (!secrets?.encrypted_private_key) {
    throw new Error("No key backup. Set a PIN in MESSAPP first.");
  }

  const jwk = await unwrapPrivateKey(pin, secrets.encrypted_private_key);
  const keyring = await createKeyring(jwk);

  // A different public half would mean decrypting with someone else's key.
  if (secrets.public_key) {
    const published = JSON.parse(secrets.public_key);
    if (published.x !== keyring.publicJwk.x) {
      throw new Error("Key backup does not match your published key.");
    }
  }

  return { keyring, privateJwk: JSON.stringify(jwk) };
};
