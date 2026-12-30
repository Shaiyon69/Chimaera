import type { MessageAttachment } from "./attachments";
import type { MessageReaction } from "./reactions-core";
import type { ChannelPoll } from "./servers-core";

/** Mirrors the global `ChatSystemLine`. */
export interface SystemLine {
  kind: "created" | "added" | "removed" | "left";
  target: string | null;
}

/** Mirrors the global `ChatCallRecord`. */
export interface CallRecord {
  video: boolean;
  /** How long they talked; absent when nobody answered. */
  seconds?: number;
}

/** Mirrors the global `ChatLinkPreview`. */
export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  site: string;
  image?: string;
}

/** One message as the chat panel shows it, whichever format it came in. */
export interface ChatLine {
  id: string;
  /** Profile id; in a group `mine` alone can't tell people apart. */
  sender: string;
  mine: boolean;
  text: string | null;
  createdAt: string;
  attachments: MessageAttachment[];
  replyToId: string | null;
  edited: boolean;
  reactions: MessageReaction[];
  /** Images on an old-format DM that could not be copied (gone, or no key opens them). */
  oldPhotos?: number;
  /** Images on an old-format DM that are still being copied. */
  photosComing?: number;
  /** A group's membership line or a call, shown in grey instead of a bubble. */
  system?: SystemLine | ({ kind: "call"; target: null } & CallRecord);
  /** When it disappears, milliseconds since the Unix epoch. */
  expiresAt?: number;
  preview?: LinkPreview;
  pinned?: boolean;
  /** Servers only; shown in place of the text. */
  poll?: ChannelPoll;
  /** How many answers the thread under a channel message got. */
  threadReplies?: number;
  /** The text stays covered until clicked. */
  spoiler?: boolean;
  /** It was someone else's message first. */
  forwarded?: true;
  /** Set only on messages sent from here that the server hasn't confirmed. */
  status?: "sending" | "failed";
}

/** The fields of the global `ChatMessage` used here; tests can't see renderer globals. */
export interface StoredMessage {
  id: string;
  fromUser: string;
  at: number;
  text: string;
  replyTo?: string;
  edited: boolean;
  failed: boolean;
  reactions: Record<string, string[]>;
  files?: { name: string; mime: string; size: number; spoiler: boolean }[];
  oldPhotos?: number;
  photosComing?: number;
  system?: SystemLine;
  expiresAt?: number;
  preview?: LinkPreview;
  pinned?: boolean;
  call?: CallRecord;
  forwarded?: boolean;
}

/** Attachment ids of the new format are `<message id>:<file index>`; Rust opens the file by both. */
export const fileIndex = (attachment: MessageAttachment) =>
  Number(attachment.id.slice(attachment.message_id.length + 1));

/** A new-format message in the panel's shape. Files carry no URL: Rust fetches them by index. */
export const toChatLine = (
  message: StoredMessage,
  userId: string
): ChatLine => ({
  id: message.id,
  sender: message.fromUser,
  mine: message.fromUser === userId,
  text: message.failed ? null : message.text,
  createdAt: new Date(message.at).toISOString(),
  attachments: (message.files ?? []).map((file, index) => ({
    id: `${message.id}:${index}`,
    message_id: message.id,
    file_url: "",
    file_type: file.mime,
    file_name: file.name,
    file_size: file.size,
    is_spoiler: file.spoiler,
  })),
  replyToId: message.replyTo ?? null,
  oldPhotos: message.oldPhotos,
  photosComing: message.photosComing,
  system: message.call
    ? { kind: "call", target: null, ...message.call }
    : message.system,
  expiresAt: message.expiresAt,
  preview: message.preview,
  pinned: message.pinned,
  forwarded: message.forwarded || undefined,
  edited: message.edited,
  reactions: Object.entries(message.reactions).flatMap(([emoji, users]) =>
    users.map((profile_id) => ({ profile_id, emoji }))
  ),
});

const LOCAL = "local-";

/** The id of a line the server hasn't confirmed; the message goes out under the part after the prefix. */
export const localId = () => `${LOCAL}${crypto.randomUUID()}`;
export const messageIdOf = (id: string) => id.slice(LOCAL.length);
/** The same before and after the server confirms, so a voice message playing isn't cut off. */
export const lineKey = (id: string) =>
  id.startsWith(LOCAL) ? messageIdOf(id) : id;

/** A line with a file, not confirmed yet, that goes out under this message id. */
export const hasUnsentFile = (lines: ChatLine[], messageId: string) =>
  lines.some(
    (l) => l.status && l.attachments.length && messageIdOf(l.id) === messageId
  );

/**
 * Newer copies replace older ones by id; lines still sending stay last, unless the stored
 * message they became is here too. In a server the message lands before its file, and until
 * then the line on screen stands for it.
 */
export const mergeLines = (current: ChatLine[], page: ChatLine[]) => {
  const byId = new Map(current.map((l) => [l.id, l]));
  for (const line of page) {
    if (line.attachments.length || !hasUnsentFile(current, line.id)) {
      byId.set(line.id, line);
    }
  }
  const lines = [...byId.values()].filter(
    (l) => !l.status || !byId.has(messageIdOf(l.id))
  );
  const settled = lines
    .filter((l) => !l.status)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    );
  return [...settled, ...lines.filter((l) => l.status)];
};

/**
 * Leaves out lines the newest page should hold but doesn't: they were unsent. `known` is what was
 * on screen when the page was asked for, so a line that landed meanwhile stays.
 */
export const withoutGone = (
  current: ChatLine[],
  page: ChatLine[],
  known: ReadonlySet<string>,
  pageSize: number
) => {
  const inPage = new Set(page.map((l) => l.id));
  // A page that isn't full reaches back to the start of the chat.
  const from = page.length === pageSize ? page[0].createdAt : "";
  return current.filter(
    (l) =>
      l.status || inPage.has(l.id) || !known.has(l.id) || l.createdAt < from
  );
};

/**
 * Merges the newest page. With no line in common there is a gap before it, so the page replaces
 * the settled lines and scrolling up loads the rest again.
 */
export const mergeLatest = (
  current: ChatLine[],
  page: ChatLine[],
  pageSize: number
) => {
  const known = new Set(current.map((l) => l.id));
  const gap =
    page.length === pageSize &&
    current.some((l) => !l.status) &&
    !page.some((l) => known.has(l.id));
  return {
    gap,
    lines: mergeLines(gap ? current.filter((l) => l.status) : current, page),
  };
};

// btoa takes a binary string; chunks keep the spread under the argument limit.
export const toBase64 = (bytes: ArrayBuffer) => {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) {
    binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};
