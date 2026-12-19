import type { MessageAttachment } from "./attachments";
import type { MessageReaction } from "./reactions-core";

/** One message as the chat panel shows it, whichever format it came in. */
export interface ChatLine {
  id: string;
  mine: boolean;
  text: string | null;
  createdAt: string;
  attachments: MessageAttachment[];
  replyToId: string | null;
  edited: boolean;
  reactions: MessageReaction[];
  /** Images on an old-format DM that could not be copied (gone, or no key opens them). */
  oldPhotos?: number;
  /** Set only on text sent from here that the server hasn't confirmed. */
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
  edited: message.edited,
  reactions: Object.entries(message.reactions).flatMap(([emoji, users]) =>
    users.map((profile_id) => ({ profile_id, emoji }))
  ),
});

/** Newer copies replace older ones by id; lines still sending stay last. */
export const mergeLines = (current: ChatLine[], page: ChatLine[]) => {
  const byId = new Map(current.map((l) => [l.id, l]));
  for (const line of page) byId.set(line.id, line);
  const lines = [...byId.values()];
  const settled = lines
    .filter((l) => !l.status)
    .sort(
      (a, b) =>
        a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    );
  return [...settled, ...lines.filter((l) => l.status)];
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
