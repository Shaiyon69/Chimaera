// A link card for a YouTube video, asked for by the browser itself. No other site is ever asked:
// it would learn who shares the link, and a page may not read its answer anyway. The app's own
// version is src-tauri/src/chat/link_preview.rs, with the same limits.
import type { LinkPreview } from "../renderer/src/pages/friends/messapp/e2ee-lines";
import { youtubeId } from "../renderer/src/pages/friends/messapp/link-preview-core.js";

const LIMIT_MS = 12_000;
const THUMB_WIDTH = 480;
const MAX_THUMB_BYTES = 40 * 1024;

const tidy = (text: unknown, length: number) =>
  typeof text === "string"
    ? [...text.replace(/\s+/g, " ").trim()].slice(0, length).join("")
    : "";

/** A small JPEG as base64, or undefined when there is none. */
const thumbnail = async (video: string): Promise<string | undefined> => {
  const picture = new Image();
  // Without it the canvas could not be read.
  picture.crossOrigin = "anonymous";
  picture.src = `https://i.ytimg.com/vi/${video}/hqdefault.jpg`;
  await picture.decode();
  const scale = Math.min(1, THUMB_WIDTH / picture.naturalWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.naturalWidth * scale);
  canvas.height = Math.round(picture.naturalHeight * scale);
  canvas
    .getContext("2d")
    ?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.75, 0.5, 0.3]) {
    const data = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
    if (data && data.length * 0.75 <= MAX_THUMB_BYTES) return data;
  }
  return undefined;
};

const within = <T>(work: Promise<T>) =>
  new Promise<T | undefined>((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), LIMIT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

export const linkPreview = async (
  link: string
): Promise<LinkPreview | null> => {
  const video = youtubeId(link);
  if (!video) return null;
  const image = within(thumbnail(video)).catch(() => undefined);
  const page = encodeURIComponent(`https://www.youtube.com/watch?v=${video}`);
  const response = await fetch(
    `https://www.youtube.com/oembed?format=json&url=${page}`,
    { signal: AbortSignal.timeout(LIMIT_MS), credentials: "omit" }
  );
  // Private and deleted videos have none.
  if (!response.ok) return null;
  const about = await response.json();
  const title = tidy(about.title, 200);
  if (!title) return null;
  return {
    url: link,
    title,
    description: tidy(about.author_name, 300),
    site: "YouTube",
    image: await image,
  };
};
