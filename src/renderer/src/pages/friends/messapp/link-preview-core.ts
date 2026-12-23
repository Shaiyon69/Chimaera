import {
  safeHttpUrl,
  splitTextNodes,
  type TextTreeNode,
} from "./markdown-core.js";

// Typed without "https://". Only common endings, so "ok.then" and "notes.txt" stay text.
const BARE =
  /(?<![\w@./:-])(?:(?:[a-z0-9-]+\.)+(?:com|net|org|edu|gov|io|gg|dev|app|tv|ai|ph|xyz|info|co)|t\.me|youtu\.be)(?![\w@-]|\.\w)(?:[/?#:][^\s<>"]*)?/;
const LINK = new RegExp(`https?:\\/\\/[^\\s<>"]+|${BARE.source}`, "gi");
const YOUTUBE_ID = /^[\w-]{11}$/;

/** Without the punctuation that ends the sentence around it. */
const trimLink = (raw: string) => {
  let link = raw.replace(/[.,;:!?'*_~\]]+$/, "");
  // "(see https://a.b)" closes the sentence's bracket, "https://a.b/x_(y)" its own.
  while (
    link.endsWith(")") &&
    link.split(")").length > link.split("(").length
  ) {
    link = link.slice(0, -1).replace(/[.,;:!?]+$/, "");
  }
  return link;
};

/** Each link in a text: where it is, as typed, and with its scheme. */
const linksIn = (text: string) =>
  [...text.matchAll(LINK)].flatMap(({ 0: raw, index }) => {
    const typed = trimLink(raw);
    const url = /^https?:/i.test(typed) ? typed : `https://${typed}`;
    return safeHttpUrl(url) ? [{ at: index, typed, url }] : [];
  });

/** The first link in a text, with "https://" in front when it was typed without. */
export const firstLink = (text: string): string | null =>
  linksIn(text)[0]?.url ?? null;

/** The text is one link and nothing else, so its preview can stand in for it. */
export const isOnlyLink = (text: string): boolean =>
  linksIn(text)[0]?.typed === text.trim();

/** remark plugin: "github.com/x" opens like "https://github.com/x", which GFM alone leaves as text. */
export function remarkBareLinks() {
  return (tree: TextTreeNode) =>
    splitTextNodes(tree, (value) => {
      const found = linksIn(value);
      if (!found.length) return null;

      const parts: TextTreeNode[] = [];
      let cursor = 0;
      for (const { at, typed, url } of found) {
        parts.push(
          { type: "text", value: value.slice(cursor, at) },
          { type: "link", url, children: [{ type: "text", value: typed }] }
        );
        cursor = at + typed.length;
      }
      parts.push({ type: "text", value: value.slice(cursor) });
      return parts.filter((part) => part.value !== "");
    });
}

/** The video a YouTube link opens, or null for any other link. */
export const youtubeId = (link: string): string | null => {
  const href = safeHttpUrl(link);
  if (!href) return null;
  const url = new URL(href);
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const [first, second] = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = first;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (first === "watch") id = url.searchParams.get("v");
    else if (["shorts", "live", "embed"].includes(first)) id = second;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
};
