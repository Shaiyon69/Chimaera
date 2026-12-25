import { parseRing, type CallRing } from "./call-core.js";

/** The page a tapped push opens. A group or a channel is its own chat; a DM opens by its sender. */
export const pushPath = (data: Record<string, string>) => {
  const room = data.is_group === "true" ? data.dm_room_id : data.sender_id;
  const chat = {
    dm_message: room,
    call: room,
    missed_call: room,
    channel_message: data.channel_id,
  }[data.type];
  return chat ? `/friends?chat=${encodeURIComponent(chat)}` : "/friends";
};

export interface PushedRing {
  ring: CallRing;
  /** "Answer" was pressed, not the notification itself. */
  answer: boolean;
}

/** The call a tapped notification rang for. */
export const pushedRing = (data: Record<string, string>): PushedRing | null => {
  if (data.type !== "call") return null;
  const ring = parseRing({
    id: data.call_id,
    roomId: data.dm_room_id,
    from: data.sender_id,
    video: data.video === "true",
  });
  return ring && { ring, answer: data.answer === "true" };
};

/** What a server tells me about; the values MessApp stores. No choice yet means "all". */
export const SERVER_LEVELS = ["all", "mentions", "none"] as const;
export type ServerLevel = (typeof SERVER_LEVELS)[number];

interface ChannelMessageFacts {
  level: ServerLevel;
  mentioned: boolean;
  /** Null outside a thread; in one, whether I wrote in it. */
  inThread: boolean | null;
  attachmentKind: string | null;
}

/**
 * The text key a channel message is announced with, or null to stay quiet. The same rules as
 * the server's push (`applyNotificationLevels` in send-message-push).
 */
export const channelAction = ({
  level,
  mentioned,
  inThread,
  attachmentKind,
}: ChannelMessageFacts) => {
  if (level === "none") return null;
  if (mentioned) return "mentioned_you";
  if (level === "mentions" || inThread === false) return null;
  if (!attachmentKind) return "sent_message";
  return ["photo", "gif", "file"].includes(attachmentKind)
    ? (`sent_${attachmentKind}` as "sent_photo" | "sent_gif" | "sent_file")
    : "sent_attachment";
};
