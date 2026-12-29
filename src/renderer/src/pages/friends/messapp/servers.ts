import { logger } from "@renderer/logger";
import {
  MESSAGE_PAGE_SIZE,
  ORIGIN,
  changedOrThrow,
  fetchBlockedIds,
  fetchProfiles,
  orThrow,
  type MessappProfile,
} from "./api";
import { attachmentObjectPath, isOutsideFile } from "./attachment-blob";
import {
  BUCKET,
  type MessageAttachment,
  type PreparedImage,
} from "./attachments";
import { messapp } from "./client";
import { chatFiles } from "./file-cache";
import { attachmentKind, fileKind } from "./file-kinds-core";
import { klipyGif } from "./klipy-core";
import { mentions } from "./mentions-core";
import { deletePicture, uploadProfileImage } from "./profile";
import { shownName } from "./profile-merge";
import { channelAction, type ServerLevel } from "./push-core";
import {
  accessRows,
  byRankThenName,
  channelFilePath,
  parseChannelEvent,
  samePoll,
  usableInvites,
  type AccessRow,
  type ChannelMessage,
  type ChatServer,
  type InvitePreview,
  type InviteRow,
  type ServerCategory,
  type ServerChannel,
  type ServerRank,
} from "./servers-core";
import { createWarmer } from "./warm-core";

// Servers are not encrypted: the server's row rules decide who reads and writes.

const MESSAGE_SELECT =
  "id, profile_id, content, created_at, is_edited, is_spoiler, reply_to_message_id, expires_at, " +
  "thread_reply_count, " +
  "message_reactions(profile_id, emoji), " +
  "message_attachments(id, message_id, file_url, file_type, file_name, file_size, is_spoiler), " +
  "polls(question, options, allow_multiple, poll_votes(profile_id, option_index))";

const ACCESS_SELECT =
  "permission_overwrites(target, role_id, profile_id, allow, deny)";

type CategoryRow = Omit<ServerCategory, "access"> & {
  permission_overwrites: AccessRow[];
};
const toCategory = ({
  permission_overwrites: access,
  ...category
}: CategoryRow): ServerCategory => ({ ...category, access });

const fetchServers = async (userId: string): Promise<ChatServer[]> =>
  orThrow<
    {
      id: string;
      name: string;
      owner_id: string;
      icon_url: string | null;
      server_members: { joined_at: string; role: ServerRank }[];
      categories: CategoryRow[];
    }[]
  >(
    await messapp
      .from("servers")
      .select(
        "id, name, owner_id, icon_url, server_members!inner(joined_at, role), " +
          `categories!categories_server_id_fkey(id, name, position, ${ACCESS_SELECT})`
      )
      .eq("server_members.profile_id", userId)
      .order("name")
      .overrideTypes<never[], { merge: false }>()
  ).map((row) => ({
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    iconUrl: row.icon_url,
    joinedAt: row.server_members[0].joined_at,
    myRank: row.owner_id === userId ? "owner" : row.server_members[0].role,
    categories: row.categories.map(toCategory),
  }));

const notExpired = () =>
  `expires_at.is.null,expires_at.gt.${new Date().toISOString()}`;

// channels.last_message_at is not used: my own messages, thread replies and blocked people move
// it, and a channel nobody wrote in has one too.
const fetchChannels = async (
  userId: string,
  blocked: ReadonlySet<string>
): Promise<ServerChannel[]> =>
  orThrow<
    {
      id: string;
      type: ServerChannel["type"];
      name: string;
      topic: string | null;
      position: number | null;
      sync_permissions: boolean;
      permission_overwrites: AccessRow[];
      messages: { created_at: string }[];
      categories: CategoryRow & { server_id: string };
    }[]
  >(
    await messapp
      .from("channels")
      .select(
        `id, type, name, topic, position, sync_permissions, ${ACCESS_SELECT}, ` +
          `categories!inner(id, server_id, name, position, ${ACCESS_SELECT}), ` +
          "messages!messages_channel_id_fkey(created_at)"
      )
      .in("type", ["text", "voice"])
      .is("messages.thread_root_id", null)
      .eq("messages.is_deleted", false)
      .not("messages.profile_id", "in", `(${[userId, ...blocked].join(",")})`)
      .or(notExpired(), { referencedTable: "messages" })
      .order("created_at", { referencedTable: "messages", ascending: false })
      .limit(1, { referencedTable: "messages" })
      .overrideTypes<never[], { merge: false }>()
  ).map(({ categories: { server_id, ...category }, ...row }) => ({
    id: row.id,
    type: row.type,
    serverId: server_id,
    name: row.name,
    topic: row.topic,
    position: row.position,
    lastMessageAt: row.messages[0]?.created_at ?? null,
    access: row.sync_permissions ? null : row.permission_overwrites,
    category: toCategory(category),
  }));

const fetchChannelReads = async (userId: string) =>
  new Map(
    orThrow<{ channel_id: string; last_read_at: string }[]>(
      await messapp
        .from("channel_reads")
        .select("channel_id, last_read_at")
        .eq("profile_id", userId)
    ).map((row) => [row.channel_id, row.last_read_at])
  );

/** My servers, the channels I can see in them, and how far I read each. */
export const fetchServerList = async (userId: string) => {
  const [servers, channels, reads] = await Promise.all([
    fetchServers(userId),
    fetchBlockedIds(userId).then((blocked) => fetchChannels(userId, blocked)),
    fetchChannelReads(userId),
  ]);
  return { servers, channels, reads };
};

export const writeChannelRead = async (
  userId: string,
  channelId: string,
  at: string
) => {
  orThrow(
    await messapp
      .from("channel_reads")
      .upsert(
        { profile_id: userId, channel_id: channelId, last_read_at: at },
        { onConflict: "profile_id,channel_id" }
      )
  );
};

/** How much a server tells me about, on every device. */
export const fetchServerLevel = async (
  userId: string,
  serverId: string
): Promise<ServerLevel> =>
  orThrow<{ level: ServerLevel }[]>(
    await messapp
      .from("server_notification_preferences")
      .select("level")
      .match({ server_id: serverId, profile_id: userId })
  )[0]?.level ?? "all";

export const saveServerLevel = async (
  userId: string,
  serverId: string,
  level: ServerLevel
) => {
  orThrow(
    await messapp
      .from("server_notification_preferences")
      .upsert(
        { server_id: serverId, profile_id: userId, level },
        { onConflict: "server_id,profile_id" }
      )
  );
};

/** Who wrote a channel message, where, and what to say about it. Null when it stays quiet. */
// shortcut: two or three requests for each message heard; keep levels and names once channels
// get busy.
export const fetchChannelNotice = async (userId: string, messageId: string) => {
  const message = orThrow<
    {
      profile_id: string;
      content: string | null;
      thread_root_id: string | null;
      attachment_kind: string | null;
      channels: {
        name: string;
        categories: {
          servers: {
            name: string;
            server_notification_preferences: { level: ServerLevel }[];
          };
        };
      };
    }[]
  >(
    await messapp
      .from("messages")
      .select(
        "profile_id, content, thread_root_id, attachment_kind, " +
          "channels!messages_channel_id_fkey!inner(name, categories!inner(" +
          "servers!categories_server_id_fkey!inner(name, server_notification_preferences(level))))"
      )
      .eq("id", messageId)
      .overrideTypes<never[], { merge: false }>()
  )[0];
  if (!message) return null;
  const { servers: server } = message.channels.categories;
  // Only my own row is readable.
  const level = server.server_notification_preferences[0]?.level ?? "all";
  if (level === "none") return null;

  const root = message.thread_root_id;
  const [people, mine] = await Promise.all([
    fetchProfiles([message.profile_id, userId]),
    root &&
      messapp
        .from("messages")
        .select("id")
        .eq("profile_id", userId)
        .or(`id.eq.${root},thread_root_id.eq.${root}`)
        .limit(1),
  ]);
  const sender = people.find(({ id }) => id === message.profile_id);
  const me = people.find(({ id }) => id === userId);
  const action = channelAction({
    level,
    mentioned: Boolean(me && mentions(message.content ?? "", me.username)),
    inThread: mine ? orThrow<{ id: string }[]>(mine).length > 0 : null,
    attachmentKind:
      message.attachment_kind ?? (klipyGif(message.content) ? "gif" : null),
  });
  if (!sender || !action) return null;
  return { action, sender, place: `${server.name} #${message.channels.name}` };
};

/** The key makes a retry return the server the first try made, instead of a second one. */
export const createServer = async (name: string, idempotencyKey: string) =>
  orThrow<{ id: string }>(
    await messapp.rpc("create_server", {
      server_name: name,
      idempotency_key: idempotencyKey,
    })
  ).id;

/** What an invite leads to, before joining. It changes nothing. */
export const previewInvite = async (code: string) =>
  orThrow<InvitePreview[]>(
    await messapp.rpc("preview_invite", { invite: code })
  )[0];

export const joinServer = async (code: string) =>
  orThrow<{ id: string }>(
    await messapp.rpc("join_server_by_code", { invite: code })
  ).id;

export const leaveServer = async (serverId: string) => {
  orThrow(await messapp.rpc("leave_server", { target_server_id: serverId }));
};

export const deleteServer = async (serverId: string) => {
  orThrow(await messapp.rpc("delete_server", { target_server_id: serverId }));
};

/** My own working invite to the server, or a new one. */
export const getInviteCode = async (userId: string, serverId: string) => {
  const mine = orThrow<InviteRow[]>(
    await messapp
      .from("invites")
      .select("code, uses_left, expires_at")
      .match({ server_id: serverId, created_by: userId })
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
  );
  return (
    usableInvites(mine, Date.now())[0] ??
    orThrow<InviteRow>(
      await messapp.rpc("create_server_invite", { target_server_id: serverId })
    )
  ).code;
};

/** Every invite people can still join with. Row rules show all of them to owners and admins only. */
export const fetchInvites = async (serverId: string) =>
  usableInvites(
    orThrow<(InviteRow & { id: string })[]>(
      await messapp
        .from("invites")
        .select("id, code, uses_left, expires_at")
        .eq("server_id", serverId)
        .is("revoked_at", null)
        .order("created_at", { ascending: false })
    ),
    Date.now()
  );

export const revokeInvite = async (inviteId: string) => {
  orThrow(
    await messapp.rpc("revoke_server_invite", { target_invite_id: inviteId })
  );
};

/** `picture`: a file to upload, null for none, or undefined to leave it alone. */
export const editServer = async (
  userId: string,
  server: ChatServer,
  name: string,
  picture: File | null | undefined
) => {
  const iconUrl = picture
    ? await uploadProfileImage(userId, picture, "server")
    : picture === null
      ? null
      : server.iconUrl;
  const saved = await messapp.rpc("update_server", {
    target_server_id: server.id,
    new_name: name,
    new_icon_url: iconUrl,
  });
  // Without a code the answer was lost, and the server may already show the new picture.
  if (saved.error?.code && picture && iconUrl) {
    await deletePicture(userId, iconUrl, "server");
  }
  orThrow(saved);
  if (server.iconUrl && server.iconUrl !== iconUrl) {
    await deletePicture(userId, server.iconUrl, "server");
  }
};

// The id is made here because the row rules can't show a new row to its own insert.
export const createCategory = async (
  serverId: string,
  name: string,
  position: number
) => {
  const id = crypto.randomUUID();
  orThrow(
    await messapp
      .from("categories")
      .insert({ id, server_id: serverId, name, position })
  );
  return id;
};

export const renameCategory = async (id: string, name: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp
        .from("categories")
        .update({ name })
        .eq("id", id)
        .select("id")
    )
  );

/** Takes the category's channels and their messages with it. */
export const deleteCategory = async (id: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp.from("categories").delete().eq("id", id).select("id")
    )
  );

interface ChannelFields {
  name: string;
  topic: string | null;
  category_id: string;
  position?: number;
  /** The channel is seen by whoever sees its category. */
  sync_permissions?: boolean;
}

export const createChannel = async (
  fields: ChannelFields & { type: ServerChannel["type"] }
) => {
  const id = crypto.randomUUID();
  orThrow(await messapp.from("channels").insert({ id, ...fields }));
  return id;
};

export const updateChannel = async (
  id: string,
  fields: Partial<ChannelFields>
) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp.from("channels").update(fields).eq("id", id).select("id")
    )
  );

export const deleteChannel = async (id: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp.from("channels").delete().eq("id", id).select("id")
    )
  );

/**
 * Null lets everyone in the server see it; a list lets in only those, as `allowedKeys` names them.
 * Either way a role or person MESSAPP shut out by name stays out until they are let in by name.
 */
type Allowed = string[] | null;

const writeAccess = async (
  place: { category_id: string } | { channel_id: string },
  allowed: Allowed
) => {
  let kept: string[] = [];
  if (allowed) {
    // One statement, so there is no moment when half of it counts.
    kept = orThrow<{ id: string }[]>(
      await messapp
        .from("permission_overwrites")
        .upsert(
          accessRows(allowed).map((row) => ({ ...place, ...row })),
          { onConflict: "category_id,channel_id,target,role_id,profile_id" }
        )
        .select("id")
    ).map((row) => row.id);
  }
  let rest = messapp
    .from("permission_overwrites")
    .delete()
    .match(place)
    .or("target.eq.everyone,allow.neq.0");
  if (kept.length) rest = rest.not("id", "in", `(${kept.join(",")})`);
  orThrow(await rest);
};

export const setCategoryAccess = (id: string, allowed: Allowed) =>
  writeAccess({ category_id: id }, allowed);

/** Undefined follows the category. The steps are ordered so a failed one never opens the channel. */
export const setChannelAccess = async (
  id: string,
  allowed: Allowed | undefined
) => {
  if (allowed === undefined) {
    await updateChannel(id, { sync_permissions: true });
    await writeAccess({ channel_id: id }, null);
  } else {
    await writeAccess({ channel_id: id }, allowed);
    await updateChannel(id, { sync_permissions: false });
  }
};

export interface ServerRole {
  id: string;
  name: string;
  position: number | null;
  members: string[];
}

/** The server's own roles. They only decide who sees a channel; ranks decide who may do what. */
export const fetchServerRoles = async (
  serverId: string
): Promise<ServerRole[]> =>
  orThrow<
    {
      id: string;
      name: string;
      position: number | null;
      server_member_roles: { profile_id: string }[];
    }[]
  >(
    await messapp
      .from("server_roles")
      .select("id, name, position, server_member_roles(profile_id)")
      .eq("server_id", serverId)
      .order("position")
      .order("name")
  ).map(({ server_member_roles, ...role }) => ({
    ...role,
    members: server_member_roles.map((row) => row.profile_id),
  }));

/** Makes the role when it is new, then gives it to exactly `members`. */
export const saveServerRole = async (
  serverId: string,
  role: ServerRole,
  isNew: boolean
) => {
  const { id, name, position, members } = role;
  if (isNew) {
    // Upsert: a retry after only the people failed must not make a second role.
    orThrow(
      await messapp
        .from("server_roles")
        .upsert({ id, server_id: serverId, name, position })
    );
  } else {
    changedOrThrow(
      orThrow<{ id: string }[]>(
        await messapp
          .from("server_roles")
          .update({ name })
          .eq("id", id)
          .select("id")
      )
    );
  }
  // Asked now: a try that failed halfway may have changed it since the dialog opened.
  const had = orThrow<{ profile_id: string }[]>(
    await messapp
      .from("server_member_roles")
      .select("profile_id")
      .eq("role_id", id)
  ).map((row) => row.profile_id);
  const removed = had.filter((person) => !members.includes(person));
  if (removed.length) {
    orThrow(
      await messapp
        .from("server_member_roles")
        .delete()
        .eq("role_id", id)
        .in("profile_id", removed)
    );
  }
  const added = members.filter((person) => !had.includes(person));
  if (added.length) {
    orThrow(
      await messapp.from("server_member_roles").upsert(
        added.map((person) => ({ role_id: id, profile_id: person })),
        { onConflict: "role_id,profile_id", ignoreDuplicates: true }
      )
    );
  }
};

export const deleteServerRole = async (id: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp.from("server_roles").delete().eq("id", id).select("id")
    )
  );

const unknownProfile = (id: string, username: string): MessappProfile => ({
  id,
  username,
  unique_tag: null,
  public_key: null,
});

export interface ServerMember {
  profile: MessappProfile;
  rank: ServerRank;
  timedOutUntil: string | null;
}

// shortcut: one page, so a server past 1000 members shows only the first 1000. Page it then.
export const fetchServerMembers = async (
  serverId: string
): Promise<ServerMember[]> => {
  const rows = orThrow<
    { profile_id: string; role: ServerRank; timed_out_until: string | null }[]
  >(
    await messapp
      .from("server_members")
      .select("profile_id, role, timed_out_until")
      .eq("server_id", serverId)
      .order("joined_at")
  );
  const profiles = new Map(
    (await fetchProfiles(rows.map((row) => row.profile_id))).map((p) => [
      p.id,
      p,
    ])
  );
  return rows
    .map((row) => ({
      profile:
        profiles.get(row.profile_id) ?? unknownProfile(row.profile_id, ""),
      rank: row.role,
      timedOutUntil: row.timed_out_until,
    }))
    .sort((a, b) =>
      byRankThenName(
        { rank: a.rank, name: shownName(a.profile) },
        { rank: b.rank, name: shownName(b.profile) }
      )
    );
};

export interface ModerationEntry {
  id: string;
  action:
    | "kick"
    | "ban"
    | "unban"
    | "role_change"
    | "message_delete"
    | "timeout"
    | "untimeout";
  reason: string | null;
  metadata: { to?: ServerRank; until?: string };
  created_at: string;
  actor_username: string | null;
  target_username: string | null;
}

/** Newest first, 100 at most, which is all the server gives. Empty below moderator. */
export const fetchModerationLog = async (serverId: string) =>
  orThrow<ModerationEntry[]>(
    await messapp.rpc("get_server_moderation_log", {
      target_server_id: serverId,
      max_rows: 100,
    })
  );

/** For owners and admins; anyone else gets an empty list. */
export const fetchServerBans = async (
  serverId: string
): Promise<MessappProfile[]> => {
  const rows = orThrow<{ profile_id: string; created_at: string }[]>(
    await messapp
      .from("server_bans")
      .select("profile_id, created_at")
      .eq("server_id", serverId)
      .order("created_at", { ascending: false })
  );
  if (!rows.length) return [];
  // Row rules hide the profile of a banned stranger, but the moderation log holds the name. It has
  // no profile id; a ban and its log entry are written in one transaction, so their times match.
  // shortcut: the log returns its last 100 entries, so a stranger banned before those shows as
  // unknown. Return the names with the bans when a migration next touches moderation.
  const [profiles, log] = await Promise.all([
    fetchProfiles(rows.map((row) => row.profile_id)),
    fetchModerationLog(serverId),
  ]);
  return rows.map(
    (row) =>
      profiles.find((p) => p.id === row.profile_id) ??
      unknownProfile(
        row.profile_id,
        log.find((e) => e.action === "ban" && e.created_at === row.created_at)
          ?.target_username ?? ""
      )
  );
};

export const setMemberRank = async (
  serverId: string,
  profileId: string,
  rank: ServerRank
) => {
  orThrow(
    await messapp.rpc("set_server_member_role", {
      target_server_id: serverId,
      target_profile_id: profileId,
      new_role: rank,
    })
  );
};

export const kickMember = async (
  serverId: string,
  profileId: string,
  reason: string | null
) => {
  orThrow(
    await messapp.rpc("kick_server_member", {
      target_server_id: serverId,
      target_profile_id: profileId,
      kick_reason: reason,
    })
  );
};

export const banMember = async (
  serverId: string,
  profileId: string,
  reason: string | null
) => {
  orThrow(
    await messapp.rpc("ban_server_member", {
      target_server_id: serverId,
      target_profile_id: profileId,
      ban_reason: reason,
    })
  );
};

export const unbanMember = async (serverId: string, profileId: string) => {
  orThrow(
    await messapp.rpc("unban_server_member", {
      target_server_id: serverId,
      target_profile_id: profileId,
    })
  );
};

/** Zero minutes ends the timeout. */
export const timeOutMember = async (
  serverId: string,
  profileId: string,
  minutes: number,
  reason: string | null
) => {
  orThrow(
    await messapp.rpc("timeout_server_member", {
      target_server_id: serverId,
      target_profile_id: profileId,
      duration_minutes: minutes,
      timeout_reason: reason,
    })
  );
};

/** Removes someone else's message. The server queues its files for deletion and logs it. */
export const moderateMessage = async (messageId: string) => {
  orThrow(
    await messapp.rpc("moderate_server_message", {
      target_message_id: messageId,
      moderation_reason: null,
    })
  );
};

/** The channel's own messages, or a thread: the message it hangs from and its answers. */
const channelMessages = (channelId: string, threadId: string | null) => {
  const query = messapp
    .from("messages")
    .select(MESSAGE_SELECT)
    .eq("channel_id", channelId)
    .eq("is_deleted", false)
    .or(notExpired());
  return threadId
    ? query.or(`id.eq.${threadId},thread_root_id.eq.${threadId}`)
    : query.is("thread_root_id", null);
};

/** One page of history, oldest first. `before` pages back from a message's created_at. */
export const fetchChannelMessages = async (
  channelId: string,
  threadId: string | null,
  before?: string
) => {
  let query = channelMessages(channelId, threadId);
  if (before) query = query.lt("created_at", before);
  return orThrow<ChannelMessage[]>(
    await query
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE)
      .overrideTypes<never[], { merge: false }>()
  ).toReversed();
};

/** The newest page of the channel the pointer is on. */
export const channelWarmer = createWarmer((channelId) =>
  fetchChannelMessages(channelId, null)
);

export const fetchChannelMessagesById = async (
  channelId: string,
  threadId: string | null,
  ids: string[]
) =>
  orThrow<ChannelMessage[]>(
    await channelMessages(channelId, threadId)
      .in("id", ids)
      .overrideTypes<never[], { merge: false }>()
  );

/** The server's rules said no: timed out, terms not accepted, or no longer a member. */
export class SendRefused extends Error {}

interface OutgoingMessage {
  id: string;
  userId: string;
  channelId: string;
  threadId: string | null;
  content: string;
  replyToId: string | null;
}

/** Sends under a fixed id, so a retry after a lost answer can't post twice. Null if it is gone. */
export const sendChannelMessage = async (
  message: OutgoingMessage,
  file?: PreparedImage
): Promise<ChannelMessage | null> => {
  const result = await messapp
    .from("messages")
    .insert({
      id: message.id,
      profile_id: message.userId,
      channel_id: message.channelId,
      thread_root_id: message.threadId,
      content: message.content,
      reply_to_message_id: message.replyToId,
      is_encrypted: false,
      attachment_kind: file ? attachmentKind(file.type, file.name) : null,
      origin: ORIGIN,
    })
    .select(MESSAGE_SELECT)
    .single()
    .overrideTypes<never, { merge: false }>();
  if (result.error?.code === "42501") {
    throw new SendRefused(result.error.message);
  }
  // The message replied to was deleted meanwhile. A trigger says so first, without its own code.
  if (
    message.replyToId &&
    (result.error?.code === "23503" ||
      result.error?.message.includes("reply target"))
  ) {
    return sendChannelMessage({ ...message, replyToId: null }, file);
  }
  if (result.error?.code === "23505") {
    const [sent] = await fetchChannelMessagesById(
      message.channelId,
      message.threadId,
      [message.id]
    );
    return sent ?? null;
  }
  return orThrow<ChannelMessage>(result);
};

/** Takes back whatever part of a file message got through. Never throws. */
export const undoChannelFile = async (
  { id, userId, channelId }: OutgoingMessage,
  name: string
) => {
  const { error: messageError } = await messapp
    .from("messages")
    .delete()
    .eq("id", id);
  const { error: fileError } = await messapp.storage
    .from(BUCKET)
    .remove([channelFilePath(userId, channelId, id, name)]);
  const error = messageError ?? fileError;
  if (error) logger.error("Failed to take back a channel file", error);
};

/**
 * Same order as MESSAPP: upload, then the message row, then the attachment row. Every step is
 * safe to repeat, so a retry carries on from where the last try stopped. Null if it is gone.
 */
export const sendChannelFile = async (
  message: OutgoingMessage,
  file: PreparedImage
): Promise<ChannelMessage | null> => {
  const { id, userId, channelId, threadId } = message;
  const path = channelFilePath(userId, channelId, id, file.name);
  const type = file.type || "application/octet-stream";
  const bucket = messapp.storage.from(BUCKET);

  const { error: uploadError } = await bucket.upload(
    path,
    new Blob([file.bytes], { type }),
    { contentType: type, upsert: false }
  );
  if (uploadError) {
    const { statusCode } = uploadError as { statusCode?: string };
    if (statusCode === "403") throw new SendRefused(uploadError.message);
    // 409: an earlier try got this far.
    if (statusCode !== "409") throw new Error(uploadError.message);
  }

  try {
    if (!(await sendChannelMessage(message, file))) return null;
  } catch (err) {
    await undoChannelFile(message, file.name);
    throw err;
  }

  const { error } = await messapp.from("message_attachments").insert({
    // The message's own id: a second insert is refused, not doubled.
    id,
    message_id: id,
    file_url: bucket.getPublicUrl(path).data.publicUrl,
    file_type: type,
    file_name: file.name.slice(0, 160),
    file_size: file.size,
    is_spoiler: fileKind(type, file.name) === "image",
  });
  if (error && error.code !== "23505") {
    // Without a code the answer was lost, and the file may be there for all to see.
    if (error.code) await undoChannelFile(message, file.name);
    throw new Error(error.message);
  }

  const [sent] = await fetchChannelMessagesById(channelId, threadId, [id]);
  return sent ?? null;
};

export const updateChannelMessage = async (id: string, content: string) =>
  changedOrThrow(
    orThrow<{ id: string }[]>(
      await messapp
        .from("messages")
        .update({
          content,
          is_encrypted: false,
          is_edited: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
        .select("id")
    )
  );

/** Returns the id of the message that carries the poll. */
export const createPoll = async (
  channelId: string,
  poll: { question: string; options: string[]; multiple: boolean }
) =>
  orThrow<string>(
    await messapp.rpc("create_poll", {
      target_channel_id: channelId,
      poll_question: poll.question,
      poll_options: poll.options,
      poll_allow_multiple: poll.multiple,
    })
  );

/** The id of this poll if I posted it after `after`, a message time. */
export const findMyPoll = async (
  channelId: string,
  userId: string,
  poll: { question: string; options: string[] },
  after: string
) =>
  orThrow<ChannelMessage[]>(
    await channelMessages(channelId, null)
      .eq("profile_id", userId)
      .gt("created_at", after)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_PAGE_SIZE)
      .overrideTypes<never[], { merge: false }>()
  ).find(({ polls }) => polls && samePoll(polls, poll))?.id ?? null;

/** Replaces all my votes; an empty list takes them back. */
export const votePoll = async (messageId: string, choice: number[]) => {
  orThrow(
    await messapp.rpc("vote_poll", {
      target_message_id: messageId,
      option_indexes: choice,
    })
  );
};

/** A link that downloads the file under its own name; good for a minute. */
export const channelFileUrl = async (attachment: MessageAttachment) => {
  if (isOutsideFile(attachment.file_url)) return attachment.file_url;
  const { data, error } = await messapp.storage
    .from(BUCKET)
    .createSignedUrl(attachmentObjectPath(attachment.file_url), 60, {
      download: attachment.file_name,
    });
  if (error) throw error;
  return data.signedUrl;
};

export const channelFileKey = ({ message_id, id }: MessageAttachment) =>
  `${message_id}:${id}`;

/** A file sent in a channel, for showing it in the chat. */
export const loadChannelFile = (attachment: MessageAttachment) =>
  chatFiles.get(channelFileKey(attachment), async () => {
    const response = await fetch(await channelFileUrl(attachment));
    if (!response.ok) throw new Error(`Channel file: HTTP ${response.status}`);
    return new Blob([await response.arrayBuffer()], {
      type: attachment.file_type,
    });
  });

// Until the server confirms a leave, the client hands the old connection back for the same
// channel, and that one never connects again. So opening a channel waits for its last leave.
const leaving = new Map<string, Promise<unknown>>();

/** Live changes in one channel or thread. Payloads carry ids only; `onChange` means fetch it again. */
export const subscribeToChannel = (
  channelId: string,
  threadId: string | null,
  onChange: (id: string, deleted: boolean) => void,
  onStatus: (connected: boolean) => void
) => {
  let stopped = false;
  let room: ReturnType<typeof messapp.channel> | null = null;

  const start = async () => {
    await leaving.get(channelId);
    if (stopped) return;
    room = messapp
      .channel(`room:${channelId}`, { config: { private: true } })
      .on("broadcast", { event: "messages" }, ({ payload }) => {
        const message = parseChannelEvent(payload, threadId);
        if (message) onChange(message.id, message.deleted);
      });
    for (const event of [
      "message_attachments",
      "message_reactions",
      "poll_votes",
    ]) {
      room.on("broadcast", { event }, ({ payload }) => {
        if (typeof payload?.message_id === "string") {
          onChange(payload.message_id, false);
        }
      });
    }
    room.subscribe((status) => {
      if (!stopped) onStatus(status === "SUBSCRIBED");
    });
  };
  void start();

  return () => {
    stopped = true;
    if (!room) return;
    leaving.set(
      channelId,
      messapp
        .removeChannel(room)
        .catch(() => undefined)
        .finally(() => leaving.delete(channelId))
    );
  };
};
