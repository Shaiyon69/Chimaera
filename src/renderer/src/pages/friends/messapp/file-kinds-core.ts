import { IMAGE_TYPES } from "./attachment-blob.js";

/** What Rust accepts for anything that is not an image (MAX_FILE_BYTES in chat/files.rs). */
export const MAX_FILE_BYTES = 49 * 1024 * 1024;

export type FileKind = "image" | "video" | "voice" | "file";

const VIDEO_TYPES = ["video/mp4", "video/webm", "video/ogg", "video/quicktime"];
const VOICE_NAME = /^voice-message-(\d{1,5})s\.[a-z0-9]+$/;

/** Best first; Linux, Windows and Android all record the first one. */
export const RECORDING_TYPES = [
  "audio/webm;codecs=opus",
  "audio/ogg;codecs=opus",
  "audio/mp4",
];

/** For clips from the in-app camera. MP4 first: every other app plays it. */
export const CLIP_TYPES = [
  "video/mp4;codecs=avc1.42E028,mp4a.40.2",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

const bareType = (type: string) =>
  type.replace("encrypted:", "").split(";", 1)[0].trim().toLowerCase();

/**
 * How a chat file is shown. Only the listed types ever play or draw in the app; anything else,
 * SVG and HTML included, is a file to save.
 */
export const fileKind = (type: string, name: string): FileKind => {
  const bare = bareType(type);
  if (IMAGE_TYPES.includes(bare)) return "image";
  if (VIDEO_TYPES.includes(bare)) return "video";
  if (bare.startsWith("audio/") && VOICE_NAME.test(name)) return "voice";
  return "file";
};

/** What `messages.attachment_kind` takes, so a notification can say what was sent. */
export const attachmentKind = (type: string, name: string) => {
  const kind = fileKind(type, name);
  if (kind === "image") return bareType(type) === "image/gif" ? "gif" : "photo";
  if (kind !== "file") return kind;
  return bareType(type).startsWith("audio/") ? "audio" : "file";
};

/** What `useKeyboardImages` names a picture from the phone's keyboard, before its ending. */
export const KEYBOARD_NAME = "keyboard";

/**
 * Pictures arrive blurred, except GIFs and keyboard stickers.
 * shortcut: a PNG or WebP pasted from the keyboard's clipboard counts as a sticker too; send a
 * sticker mark with the file if that matters.
 */
export const isBlurred = (type: string, name: string) =>
  bareType(type) !== "image/gif" &&
  name !== `${KEYBOARD_NAME}.png` &&
  name !== `${KEYBOARD_NAME}.webp`;

/** Gives a re-encoded picture the ending of its new type. A name without one stays as it is. */
export const renamedTo = (name: string, type: string) =>
  name.replace(
    /\.(png|jpe?g|webp|avif)$/i,
    `.${type === "image/jpeg" ? "jpg" : type.slice("image/".length)}`
  );

const TEXT_NAME =
  /\.(txt|md|log|json|xml|ya?ml|toml|ini|cfg|conf|csv|tsv|srt|vtt|html?|css|scss|jsx?|tsx?|mjs|py|rs|go|c|h|cpp|hpp|cs|java|kt|lua|php|rb|sh|bat|ps1|sql)$/i;

/** What the viewer shows of a plain file. Text is only ever drawn as text, never run or rendered. */
export const viewKind = (
  type: string,
  name: string
): "text" | "audio" | "none" => {
  const bare = bareType(type);
  if (bare.startsWith("audio/")) return "audio";
  if (bare.startsWith("text/") || bare === "application/json") return "text";
  return TEXT_NAME.test(name) ? "text" : "none";
};

export type FileIconKind =
  | "text"
  | "code"
  | "sheet"
  | "archive"
  | "audio"
  | "image"
  | "video"
  | "app"
  | "file";

const ICON_NAMES: [RegExp, FileIconKind][] = [
  [/\.(txt|md|log|rtf|pdf|docx?|odt|epub|srt|vtt)$/i, "text"],
  [/\.(csv|tsv|xlsx?|ods)$/i, "sheet"],
  [/\.(zip|rar|7z|tar|t?gz|bz2|xz|zst|jar|pak)$/i, "archive"],
  [/\.(exe|msi|apk|appimage|deb|rpm|dmg|iso)$/i, "app"],
  [/\.(mp3|ogg|opus|wav|flac|m4a|aac)$/i, "audio"],
  [/\.(png|jpe?g|gif|webp|avif|svg|bmp|heic|psd)$/i, "image"],
  [/\.(mp4|webm|mkv|mov|avi)$/i, "video"],
  // Last: it also lists plain text names.
  [TEXT_NAME, "code"],
];

/** The icon beside a file's name. The name decides; the type fills in when it says nothing. */
export const fileIcon = (type: string, name: string): FileIconKind => {
  const known = ICON_NAMES.find(([pattern]) => pattern.test(name));
  if (known) return known[1];
  const family = bareType(type).split("/", 1)[0];
  return ["text", "audio", "image", "video"].includes(family)
    ? (family as FileIconKind)
    : "file";
};

/** The encrypted file pointer has no field for a length, so the name carries it. */
export const voiceFileName = (seconds: number, type: string) => {
  const extension = bareType(type).slice("audio/".length);
  return `voice-message-${Math.max(1, Math.round(seconds))}s.${extension}`;
};

export const voiceSeconds = (name: string) =>
  Number(VOICE_NAME.exec(name)?.[1] ?? 0);

/** `m:ss` */
export const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/** Bar heights, 0.25 to 1, always the same for one seed: a drawn wave, not the real sound. */
export const waveBars = (seed: string, count = 28): number[] => {
  let hash = 2166136261;
  for (const char of seed) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return Array.from({ length: count }, () => {
    hash = Math.imul(hash ^ (hash >>> 13), 1540483477) + 1;
    return 0.25 + ((hash >>> 8) % 1000) / 1333;
  });
};
