import type { MessageAttachment } from "./attachments";
import { mergeLatest, withoutGone, type ChatLine } from "./e2ee-lines.js";
import type { MessageReaction } from "./reactions-core";

/** Highest first. Separate from a server's own visibility roles. */
export const SERVER_RANKS = ["owner", "admin", "moderator", "member"] as const;
export type ServerRank = (typeof SERVER_RANKS)[number];

/** Who a rule on a category or channel is for. The allow and deny bits: 1 is "can see it". */
export interface AccessRow {
  target: "everyone" | "role" | "member";
  role_id: string | null;
  profile_id: string | null;
  allow: number;
  deny: number;
}

export interface ServerCategory {
  id: string;
  name: string;
  position: number | null;
  access: AccessRow[];
}

export interface ChatServer {
  id: string;
  name: string;
  ownerId: string;
  iconUrl: string | null;
  joinedAt: string;
  myRank: ServerRank;
  /** The ones I can see, empty ones included. */
  categories: ServerCategory[];
}

export interface ServerChannel {
  id: string;
  /** A voice channel is joined, not read. */
  type: "text" | "voice";
  serverId: string;
  name: string;
  topic: string | null;
  position: number | null;
  /** The newest message by someone else that I can see in the channel itself. */
  lastMessageAt: string | null;
  /** Null: the same as its category. */
  access: AccessRow[] | null;
  category: ServerCategory;
}

export interface PollVote {
  profile_id: string;
  option_index: number;
}

export interface ChannelPoll {
  question: string;
  options: string[];
  allow_multiple: boolean;
  poll_votes: PollVote[];
}

/** A channel message as the server returns it. Not encrypted. */
export interface ChannelMessage {
  id: string;
  profile_id: string;
  content: string | null;
  created_at: string;
  is_edited: boolean | null;
  is_spoiler?: boolean;
  reply_to_message_id: string | null;
  expires_at: string | null;
  message_reactions?: MessageReaction[];
  message_attachments?: MessageAttachment[];
  thread_reply_count?: number;
  polls?: ChannelPoll | null;
}

const byPosition = (
  a: { position: number | null; name: string },
  b: { position: number | null; name: string }
) =>
  (a.position ?? Infinity) === (b.position ?? Infinity)
    ? a.name.localeCompare(b.name)
    : (a.position ?? Infinity) - (b.position ?? Infinity);

/**
 * One server's channels under their categories, both in the server's own order. Categories without
 * a channel show only when passed in.
 */
export const channelSections = (
  channels: ServerChannel[],
  serverId: string,
  categories: ServerCategory[] = []
) => {
  const sections = new Map<
    string,
    ServerCategory & { channels: ServerChannel[] }
  >(categories.map((c) => [c.id, { ...c, channels: [] }]));
  for (const channel of channels) {
    if (channel.serverId !== serverId) continue;
    const section = sections.get(channel.category.id);
    if (section) section.channels.push(channel);
    else {
      sections.set(channel.category.id, {
        ...channel.category,
        channels: [channel],
      });
    }
  }
  return [...sections.values()].sort(byPosition).map((section) => ({
    ...section,
    channels: section.channels.sort(byPosition),
  }));
};

/** The channel a server opens on. */
export const firstTextChannel = (channels: ServerChannel[], serverId: string) =>
  channelSections(channels, serverId)
    .flatMap((section) => section.channels)
    .find((channel) => channel.type === "text");

export const nextPosition = (items: { position: number | null }[]) =>
  Math.max(-1, ...items.map((item) => item.position ?? -1)) + 1;

/** Owners and admins edit the server, its channels, invites and bans. */
export const canManage = (rank: ServerRank) =>
  rank === "owner" || rank === "admin";

export const canModerate = (rank: ServerRank) => rank !== "member";

/** Kick, time out and ban reach only the ranks below mine; the server checks the same. */
export const outranks = (mine: ServerRank, theirs: ServerRank) =>
  canModerate(mine) &&
  SERVER_RANKS.indexOf(mine) < SERVER_RANKS.indexOf(theirs);

export const byRankThenName = (
  a: { rank: ServerRank; name: string },
  b: { rank: ServerRank; name: string }
) =>
  SERVER_RANKS.indexOf(a.rank) - SERVER_RANKS.indexOf(b.rank) ||
  a.name.localeCompare(b.name);

const CAN_SEE = 1;

/** Hidden from everyone but the owner, admins, and whoever is let in by name or role. */
export const isPrivate = (rows: AccessRow[]) =>
  rows.some(
    (row) =>
      row.target === "everyone" &&
      (row.deny & CAN_SEE) !== 0 &&
      (row.allow & CAN_SEE) === 0
  );

/** The roles and people let in, as the keys `accessRows` reads: `role:<id>` or `member:<id>`. */
export const allowedKeys = (rows: AccessRow[]) =>
  rows
    .filter((row) => row.target !== "everyone" && (row.allow & CAN_SEE) !== 0)
    .map((row) => `${row.target}:${row.role_id ?? row.profile_id}`);

/** The rules that hide a place from everyone except `allowed`. */
export const accessRows = (allowed: string[]): AccessRow[] => [
  {
    target: "everyone",
    role_id: null,
    profile_id: null,
    allow: 0,
    deny: CAN_SEE,
  },
  ...allowed.map((key): AccessRow => {
    const id = key.slice(key.indexOf(":") + 1);
    const isRole = key.startsWith("role:");
    return {
      target: isRole ? "role" : "member",
      role_id: isRole ? id : null,
      profile_id: isRole ? null : id,
      allow: CAN_SEE,
      deny: 0,
    };
  }),
];

export const MAX_POLL_OPTIONS = 10;

/** Votes per option, how many people voted, and the options I picked. */
export const tallyPoll = (
  { options, poll_votes }: ChannelPoll,
  userId: string
) => ({
  counts: options.map(
    (_, index) => poll_votes.filter((v) => v.option_index === index).length
  ),
  voters: new Set(poll_votes.map((v) => v.profile_id)).size,
  mine: poll_votes
    .filter((v) => v.profile_id === userId)
    .map((v) => v.option_index),
});

/** My choice after pressing one option: pressing it again takes the vote back. */
export const nextPollChoice = (
  mine: number[],
  index: number,
  multiple: boolean
) => {
  if (mine.includes(index)) return mine.filter((i) => i !== index);
  return multiple ? [...mine, index] : [index];
};

export const withMyVotes = (
  poll: ChannelPoll,
  userId: string,
  choice: number[]
): ChannelPoll => ({
  ...poll,
  poll_votes: [
    ...poll.poll_votes.filter((v) => v.profile_id !== userId),
    ...choice.map((option_index) => ({ profile_id: userId, option_index })),
  ],
});

export const samePoll = (
  a: { question: string; options: string[] },
  b: { question: string; options: string[] }
) =>
  a.question === b.question &&
  a.options.length === b.options.length &&
  a.options.every((option, index) => option === b.options[index]);

/** The options worth sending: no blanks, no repeats. */
export const cleanPollOptions = (options: string[]) => [
  ...new Set(options.map((option) => option.trim()).filter(Boolean)),
];

export const isAfter = (a: string, b: string) => Date.parse(a) > Date.parse(b);

/** A channel never opened counts from the day I joined, so a new server is not all unread. */
export const isChannelUnread = (
  channel: ServerChannel,
  readAt: string | undefined,
  joinedAt: string
) =>
  channel.lastMessageAt !== null &&
  isAfter(channel.lastMessageAt, readAt ?? joinedAt);

/** Channels with the message times heard live since they were asked for. */
export const withActivity = (
  channels: ServerChannel[],
  activity: ReadonlyMap<string, string>
) =>
  channels.map((channel) => {
    const at = activity.get(channel.id);
    return at && (!channel.lastMessageAt || isAfter(at, channel.lastMessageAt))
      ? { ...channel, lastMessageAt: at }
      : channel;
  });

const INVITE_CODE = "[A-Za-z0-9]{6,32}";
// The same links MESSAPP makes and reads.
const INVITE_LINK = new RegExp(
  `(?:https?://[^\\s/]+|messapp:/)?/invite/(${INVITE_CODE})(?![A-Za-z0-9])`
);
const BARE_CODE = new RegExp(`^${INVITE_CODE}$`);

/** The code in a pasted invite link, or the code typed by itself. */
export const parseInviteCode = (input: string): string | null => {
  const text = input.trim();
  const code =
    INVITE_LINK.exec(text)?.[1] ?? (BARE_CODE.test(text) ? text : null);
  return code?.toUpperCase() ?? null;
};

/** What `preview_invite` answers. An unknown code has a status and nothing else. */
export interface InvitePreview {
  server_id: string | null;
  server_name: string | null;
  icon_url: string | null;
  member_count: number | null;
  status: string;
  is_member: boolean;
}

export interface InviteRow {
  code: string;
  uses_left: number | null;
  expires_at: string | null;
}

export const usableInvites = <T extends InviteRow>(invites: T[], now: number) =>
  invites.filter(
    ({ uses_left, expires_at }) =>
      uses_left !== 0 && (!expires_at || Date.parse(expires_at) > now)
  );

const SERVER_ERRORS: [text: string, key: string][] = [
  // ProfileImageError, from the server's picture.
  ["image rejected: type", "picture_type_unsupported"],
  ["image rejected: size", "picture_too_large"],
  ["invalid invite", "invite_error_invalid"],
  ["invite revoked", "invite_error_expired"],
  ["invite expired", "invite_error_expired"],
  ["invite exhausted", "invite_error_expired"],
  ["membership unavailable", "invite_error_refused"],
  ["categories_server_id_name_key", "category_error_taken"],
  ["you are timed out", "server_error_timed_out"],
  ["access required", "server_error_refused"],
  ["is protected", "server_error_refused"],
  ["or protected", "server_error_refused"],
  ["row-level security", "server_error_refused"],
  ["was not changed", "server_error_refused"],
  ["member not found", "server_error_member_gone"],
  ["not a member of this server", "server_error_member_gone"],
];

/** The translation key for a refusal the server explains, or null. */
export const serverErrorKey = (err: unknown) => {
  const message = String(err).toLowerCase();
  return SERVER_ERRORS.find(([text]) => message.includes(text))?.[1] ?? null;
};

/** The message a thread hangs from was deleted, so nothing can be added to it. */
export const isThreadGone = (err: unknown) =>
  /thread root|thread_root_id/.test(
    String((err as { message?: unknown } | null)?.message ?? err)
  );

export interface ChannelEvent {
  id: string;
  channelId: string;
  createdAt: string | null;
  deleted: boolean;
}

/**
 * Reads the `messages` event of `room:<channel id>` and `channel_activity` of `user:<id>`:
 * `{ type, id, channel_id, created_at, thread_root_id, ... }`. Null for anything outside the
 * conversation: the channel itself, or the thread under the message `threadId`.
 */
export const parseChannelEvent = (
  payload: unknown,
  threadId: string | null = null
): ChannelEvent | null => {
  if (!payload || typeof payload !== "object") return null;
  const row = payload as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.channel_id !== "string") {
    return null;
  }
  const root = row.thread_root_id ?? null;
  // A thread shows the message it hangs from too.
  if (root !== threadId && row.id !== threadId) return null;
  return {
    id: row.id,
    channelId: row.channel_id,
    createdAt: typeof row.created_at === "string" ? row.created_at : null,
    deleted: row.type === "DELETE",
  };
};

/** One file per message, so a retry finds what an earlier try left. */
export const channelFilePath = (
  userId: string,
  channelId: string,
  messageId: string,
  name: string
) => {
  const extension = /\.([a-z0-9]{1,10})$/i.exec(name)?.[1] ?? "bin";
  return `${userId}/${channelId}/${messageId}.${extension.toLowerCase()}`;
};

export const toChannelLine = (
  message: ChannelMessage,
  userId: string
): ChatLine => ({
  id: message.id,
  sender: message.profile_id,
  mine: message.profile_id === userId,
  text: message.content ?? "",
  createdAt: message.created_at,
  attachments: message.message_attachments ?? [],
  replyToId: message.reply_to_message_id,
  edited: Boolean(message.is_edited),
  reactions: message.message_reactions ?? [],
  expiresAt: message.expires_at ? Date.parse(message.expires_at) : undefined,
  poll: message.polls ?? undefined,
  threadReplies: message.thread_reply_count,
  spoiler: message.is_spoiler,
});

/**
 * Merges a fresh newest page and drops what was deleted while the socket was down: lines the page
 * should hold but doesn't. `known` is what was on screen when the request began, so a message that
 * landed or changed meanwhile stays as it is. `removed` keeps a slow answer from bringing back a deleted message.
 */
export const refreshLines = (
  current: ChatLine[],
  page: ChatLine[],
  {
    pageSize,
    known,
    removed,
  }: {
    pageSize: number;
    known: ReadonlyMap<string, ChatLine>;
    removed: ReadonlySet<string>;
  }
) => {
  const newer = new Map(
    current
      .filter((l) => !l.status && known.get(l.id) !== l)
      .map((l) => [l.id, l])
  );
  return mergeLatest(
    withoutGone(current, page, new Set(known.keys()), pageSize),
    page.filter((l) => !removed.has(l.id)).map((l) => newer.get(l.id) ?? l),
    pageSize
  );
};
