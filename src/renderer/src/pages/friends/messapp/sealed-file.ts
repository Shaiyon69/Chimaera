import type { MessageAttachment } from "./attachments";
import { chatToken } from "./e2ee-chat";
import { fileIndex } from "./e2ee-lines";
import { chatFiles } from "./file-cache";

/** A file in a new-format chat. Rust downloads and decrypts; only the plain file crosses over. */
export const loadSealedFile = (roomId: string, attachment: MessageAttachment) =>
  chatFiles.get(attachment.id, async () => {
    const file = await window.electron.chatFile(
      await chatToken(),
      roomId,
      attachment.message_id,
      fileIndex(attachment)
    );
    // A plain loop: a callback per byte takes far longer on a phone.
    const raw = atob(file.data);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type: file.mime });
  });
