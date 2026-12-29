import { logger } from "@renderer/logger";

import { openDm, sendMessage, type MessappProfile } from "./api";
import { prepareFile, prepareImage, sendImageMessage } from "./attachments";
import { readDisappear } from "./disappearing-core";
import { encryptDm, type DmKeyring } from "./dm-crypto";
import { E2EE_FLAG, chatToken } from "./e2ee-chat";
import { toBase64, type LinkPreview } from "./e2ee-lines";
import { quoteOf } from "./forward-core";
import { klipyGif } from "./klipy-core";

/** A message on its way to other chats. */
export interface Forward {
  text: string;
  file: File | null;
  /** The card of the text's link, so forwarding does not contact the site again. */
  preview?: LinkPreview;
}

interface SendForwardArgs {
  userId: string;
  keyring: DmKeyring | null;
  /** The friend, or the group when `isGroup`. */
  to: MessappProfile;
  isGroup: boolean;
  what: Forward;
  /** The same for another try, so nothing arrives twice. */
  messageId: string;
}

/** The new format once both people have a device; a chat that moved to it never goes back. */
const usesNewFormat = async (friendId: string) => {
  const flag = `${E2EE_FLAG}:${friendId}`;
  if (localStorage.getItem(flag) === "1") return true;
  // A failed check must stop the send, not pick the weaker format.
  const { ready } = await window.electron.chatPeerReady(
    await chatToken(),
    friendId
  );
  if (ready) localStorage.setItem(flag, "1");
  return ready;
};

/** The old format cannot mark a forward, so it goes as a quote. A quoted GIF would be a link only. */
const sendOldForward = async (
  { userId, keyring, to, what, messageId }: SendForwardArgs,
  roomId: string,
  expiresAt?: number
) => {
  if (!keyring || !to.public_key) throw new Error("Chat is locked");
  const peerKey: JsonWebKey = JSON.parse(to.public_key);
  const text = klipyGif(what.text) ?? quoteOf(what.text).trim();
  if (!what.file) {
    const sealed = await encryptDm(keyring, peerKey, text);
    await sendMessage(
      userId,
      roomId,
      sealed,
      false,
      null,
      expiresAt,
      messageId
    );
    return;
  }
  await sendImageMessage({
    userId,
    roomId,
    keyring,
    peerKey,
    image: await prepareImage(what.file),
    caption: text,
    replyToId: null,
    expiresAt,
    messageId,
  });
};

/** Sends a forward to a chat that need not be open. */
export const sendForward = async (args: SendForwardArgs) => {
  const { userId, to, isGroup, what, messageId } = args;
  const roomId = isGroup ? to.id : await openDm(to.id);
  const stay = readDisappear(`${userId}:${to.id}`);
  const expiresAt = stay ? Date.now() + stay : undefined;

  if (!isGroup && !(await usesNewFormat(to.id))) {
    return sendOldForward(args, roomId, expiresAt);
  }

  if (what.file) {
    const prepared = await prepareFile(what.file);
    const file = {
      data: toBase64(prepared.bytes),
      mime: prepared.type,
      name: prepared.name,
      caption: what.text,
      messageId,
      expiresAt,
      forwarded: true as const,
    };
    const post = async () =>
      (isGroup
        ? window.electron.chatGroupSendFile
        : window.electron.chatSendFile)(await chatToken(), roomId, file);
    await post().catch((err) => {
      // A long upload can outlive the session; the second try has a fresh token.
      if (!String(err).includes("SESSION_EXPIRED")) throw err;
      return post();
    });
  } else {
    await (isGroup ? window.electron.chatGroupSend : window.electron.chatSend)(
      await chatToken(),
      roomId,
      {
        type: "message",
        text: what.text,
        expires_at: expiresAt,
        preview: what.preview,
        forwarded: true,
      },
      messageId
    );
  }
  window.electron
    .announceChatRooms([roomId])
    .catch((err) => logger.error("Failed to refresh the chat", err));
};
