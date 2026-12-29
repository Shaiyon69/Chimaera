import { messapp } from "./client";
import { isDuplicate, orThrow, sendMessage, type DmMessage } from "./api";
import {
  IMAGE_TYPES,
  attachmentObjectPath,
  openAttachment,
  sealAttachment,
  type AttachmentBlob,
} from "./attachment-blob";
import { encryptDm, type DmKeyring } from "./dm-crypto";
import {
  KEYBOARD_NAME,
  MAX_FILE_BYTES,
  fileKind,
  renamedTo,
} from "./file-kinds-core";

export const BUCKET = "chat-attachments";
const MAX_DIMENSION = 1920;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// Anything bigger is refused before it is read or decoded; resizing can shrink a photo, not a 100 MB file.
const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
// A PNG photo over this is worth sending as WebP, even when its size in pixels is fine.
const HEAVY_PNG_BYTES = 512 * 1024;
const SIGNED_URL_TTL_SECONDS = 3600;

export interface MessageAttachment {
  id: string;
  message_id: string;
  file_url: string;
  file_type: string;
  file_name: string;
  file_size: number;
  is_spoiler: boolean;
}

export interface PreparedImage {
  bytes: ArrayBuffer;
  type: string;
  name: string;
  size: number;
}

/** The `messapp` string for each reason a file can't be sent. */
export const FILE_ERROR_KEYS = {
  type: "image_type_unsupported",
  size: "image_too_large",
  read: "image_failed",
  file_size: "file_too_large",
  file_empty: "file_empty",
  file_read: "file_failed",
} as const;

export type ImageErrorKind = keyof typeof FILE_ERROR_KEYS;

export class ImageError extends Error {
  constructor(readonly kind: ImageErrorKind) {
    super(`Image rejected: ${kind}`);
  }
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));

const hasTransparency = (canvas: HTMLCanvasElement) => {
  const pixels = canvas
    .getContext("2d")
    ?.getImageData(0, 0, canvas.width, canvas.height).data;
  if (!pixels) return true;
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return true;
  return false;
};

/** WebP where the webview can write it. Linux's can't and hands back a PNG, so JPEG is next there. */
const smallBlob = async (canvas: HTMLCanvasElement) => {
  const blob = await canvasBlob(canvas, "image/webp");
  if (!blob || blob.type === "image/webp" || hasTransparency(canvas)) {
    return blob;
  }
  return canvasBlob(canvas, "image/jpeg");
};

/** Validates the file, shrinks anything larger than 1920px and sends heavy PNGs as WebP; GIFs stay as they are so they keep animating. */
export const prepareImage = async (file: File): Promise<PreparedImage> => {
  const type = file.type.split(";", 1)[0].trim().toLowerCase();
  if (!IMAGE_TYPES.includes(type)) throw new ImageError("type");
  // A GIF is sent as it is, so its source size is its final size.
  if (file.size > (type === "image/gif" ? MAX_IMAGE_BYTES : MAX_SOURCE_BYTES)) {
    throw new ImageError("size");
  }

  let bytes: ArrayBuffer;
  let outType = type;
  let name = file.name.slice(0, 160) || "image";

  try {
    bytes = await file.arrayBuffer();

    if (type !== "image/gif") {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(
        1,
        MAX_DIMENSION / Math.max(bitmap.width, bitmap.height)
      );
      const heavy =
        type === "image/png" &&
        file.size > HEAVY_PNG_BYTES &&
        !file.name.startsWith(`${KEYBOARD_NAME}.`);

      if (scale < 1 || heavy) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas
          .getContext("2d")
          ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

        const smaller = await smallBlob(canvas);
        if (!smaller) throw new ImageError("read");
        if (scale < 1 || smaller.size < file.size) {
          bytes = await smaller.arrayBuffer();
          outType = smaller.type;
          name = renamedTo(name, outType);
        }
      }
      bitmap.close();
    }
  } catch (err) {
    if (err instanceof ImageError) throw err;
    throw new ImageError("read");
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new ImageError("size");

  return {
    bytes,
    type: outType,
    name,
    size: bytes.byteLength,
  };
};

const PHOTO_SIDE = 512;

/**
 * The middle square of a picture, for a group's photo. Always drawn again, so a phone's
 * location and other details in the file never reach the public bucket; a GIF stops moving.
 */
export const squarePhoto = async (file: File): Promise<File> => {
  const type = file.type.toLowerCase();
  if (!IMAGE_TYPES.includes(type)) throw new ImageError("type");
  if (file.size > MAX_SOURCE_BYTES) throw new ImageError("size");

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new ImageError("read");
  });
  const from = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(PHOTO_SIDE, from);
  canvas
    .getContext("2d")
    ?.drawImage(
      bitmap,
      (bitmap.width - from) / 2,
      (bitmap.height - from) / 2,
      from,
      from,
      0,
      0,
      canvas.width,
      canvas.height
    );
  bitmap.close();
  const blob = await smallBlob(canvas);
  if (!blob) throw new ImageError("read");
  return new File([blob], renamedTo("photo", blob.type), { type: blob.type });
};

export const readFile = async (file: File): Promise<PreparedImage> => ({
  bytes: await file.arrayBuffer(),
  type: file.type,
  name: file.name,
  size: file.size,
});

/** Any file, checked and ready to send. Throws an `ImageError`. */
export const prepareFile = async (file: File): Promise<PreparedImage> => {
  if (fileKind(file.type, file.name) === "image") return prepareImage(file);
  if (!file.size) throw new ImageError("file_empty");
  if (file.size > MAX_FILE_BYTES) throw new ImageError("file_size");
  try {
    return await readFile(file);
  } catch {
    throw new ImageError("file_read");
  }
};

interface SendImageArgs {
  userId: string;
  roomId: string;
  keyring: DmKeyring;
  peerKey: JsonWebKey;
  image: PreparedImage;
  caption: string;
  replyToId: string | null;
  expiresAt?: number;
  /** The same for another try, so nothing arrives twice. */
  messageId: string;
}

/**
 * Same order as MESSAPP: upload, then the message row, then the attachment row.
 * Images are always flagged as spoilers so they arrive blurred in both apps.
 */
export const sendImageMessage = async ({
  userId,
  roomId,
  keyring,
  peerKey,
  image,
  caption,
  replyToId,
  expiresAt,
  messageId,
}: SendImageArgs): Promise<{
  message: DmMessage;
  attachment: MessageAttachment;
}> => {
  // New on every try: the server deletes the file of a removed attachment later on.
  const path = `${userId}/${roomId}/${crypto.randomUUID()}.json`;
  const blob = await sealAttachment(keyring, peerKey, image.bytes, {
    type: image.type,
    name: image.name,
    size: image.size,
  });

  const { error: uploadError } = await messapp.storage
    .from(BUCKET)
    .upload(
      path,
      new Blob([JSON.stringify(blob)], { type: "application/json" }),
      {
        contentType: "application/json",
        upsert: false,
      }
    );
  if (uploadError) throw new Error(uploadError.message);

  const removeUpload = () => messapp.storage.from(BUCKET).remove([path]);

  try {
    const message = await sendMessage(
      userId,
      roomId,
      await encryptDm(keyring, peerKey, caption),
      true,
      replyToId,
      expiresAt,
      messageId
    );

    const attachments = () => messapp.from("message_attachments");
    const added = await attachments()
      .insert({
        // One attachment per message, so another try cannot add a second.
        id: messageId,
        message_id: messageId,
        // MESSAPP readers pull the object path out of this URL and sign it themselves.
        file_url: messapp.storage.from(BUCKET).getPublicUrl(path).data
          .publicUrl,
        file_type: `encrypted:${image.type}`,
        // The real name lives inside the encrypted blob; this column is readable by the server.
        file_name: "image",
        file_size: image.size,
        is_spoiler: true,
      })
      .select()
      .single();
    if (!isDuplicate(added.error)) {
      return { message, attachment: orThrow<MessageAttachment>(added) };
    }

    // An earlier try arrived whole, with its own upload.
    const attachment = orThrow<MessageAttachment>(
      await attachments().select().eq("id", messageId).single()
    );
    await removeUpload();
    return { message, attachment };
  } catch (err) {
    // This try or an earlier one may have arrived whole, with only an answer lost.
    const found = await messapp
      .from("message_attachments")
      .select("file_url")
      .eq("id", messageId)
      .maybeSingle();
    // Not known: leave everything, another try settles it.
    if (found.error) throw err;
    if (found.data) {
      if (attachmentObjectPath(found.data.file_url) !== path) {
        await removeUpload();
      }
      throw err;
    }
    // A message without its image would show as an empty bubble in both apps.
    const { error } = await messapp
      .from("messages")
      .delete()
      .eq("id", messageId);
    // While the message may still be there, it may need this file.
    if (!error) await removeUpload();
    throw err;
  }
};

export const fetchAttachments = async (messageIds: string[]) => {
  if (!messageIds.length) return [];

  const { data, error } = await messapp
    .from("message_attachments")
    .select(
      "id, message_id, file_url, file_type, file_name, file_size, is_spoiler"
    )
    .in("message_id", messageIds);
  if (error) throw new Error(error.message);

  return data as MessageAttachment[];
};

/** Deletes the uploaded files of a message that is already gone. */
export const removeAttachmentFiles = async (
  attachments: MessageAttachment[]
) => {
  const paths = attachments
    .map((a) => attachmentObjectPath(a.file_url))
    .filter(Boolean);
  if (!paths.length) return;

  const { error } = await messapp.storage.from(BUCKET).remove(paths);
  if (error) throw new Error(error.message);
};

/** Downloads and decrypts one image. Null when it can't be opened. */
export const loadAttachmentImage = async (
  attachment: MessageAttachment,
  keyring: DmKeyring,
  sentByMe: boolean,
  peerKey: JsonWebKey | null
): Promise<Blob | null> => {
  const path = attachmentObjectPath(attachment.file_url);
  if (!path) return null;

  const { data, error } = await messapp.storage
    .from(BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (error) throw new Error(error.message);

  const response = await fetch(data.signedUrl);
  if (!response.ok)
    throw new Error(`Attachment fetch failed: ${response.status}`);

  const blob = (await response.json()) as AttachmentBlob;
  const bytes = await openAttachment(keyring, blob, sentByMe, peerKey);
  if (!bytes) return null;

  // Whatever the sender claims, only known image types are shown.
  const type = (attachment.file_type.replace("encrypted:", "") || blob.type)
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (!IMAGE_TYPES.includes(type)) return null;

  return new Blob([bytes], { type });
};

const LIST_PAGE = 1000;

const listFiles = async (bucket: string, folder: string, search?: string) => {
  const names: string[] = [];
  for (;;) {
    const { data, error } = await messapp.storage
      .from(bucket)
      .list(folder, { limit: LIST_PAGE, offset: names.length, search });
    if (error) throw new Error(error.message);
    names.push(...data.map((file) => file.name));
    if (data.length < LIST_PAGE) return names;
  }
};

const removeFiles = async (bucket: string, paths: string[]) => {
  for (let at = 0; at < paths.length; at += LIST_PAGE) {
    const { error } = await messapp.storage
      .from(bucket)
      .remove(paths.slice(at, at + LIST_PAGE));
    if (error) throw new Error(error.message);
  }
};

/**
 * Deletes what this user uploaded; deleting the account itself leaves files behind.
 * shortcut: files in chats the user already left stay, still encrypted, because the
 * storage rules hide them; clean those up on the server if it ever matters.
 */
export const removeMyFiles = async (userId: string) => {
  for (const room of await listFiles(BUCKET, userId)) {
    const folder = `${userId}/${room}`;
    const names = await listFiles(BUCKET, folder);
    await removeFiles(
      BUCKET,
      names.map((name) => `${folder}/${name}`)
    );
  }
  const mine = `${userId}-avatar-`;
  const pictures = await listFiles("avatars", "", mine);
  await removeFiles(
    "avatars",
    pictures.filter((name) => name.startsWith(mine))
  );
};
