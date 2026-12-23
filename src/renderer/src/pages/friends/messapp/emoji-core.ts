import { splitTextNodes, type TextTreeNode } from "./markdown-core.js";

/*
 * Chimaera's own emojis. A message holds only `:name:`, so other apps and older versions still
 * show something readable. The pictures are in assets/emojis (friends.scss picks them by name).
 */
export const CHIMAERA_EMOJIS = [
  "chimaera",
  "lion",
  "goat",
  "snake",
  "gg",
  "pad",
  "win",
  "loot",
  "hp",
  "potion",
  "rage",
  "afk",
] as const;

export type ChimaeraEmoji = (typeof CHIMAERA_EMOJIS)[number];

const EMOJI_IN_TEXT = new RegExp(`:(${CHIMAERA_EMOJIS.join("|")}):`, "g");

/** The text in order, with each emoji as `{ emoji }`. */
export const splitEmojis = (
  text: string
): (string | { emoji: ChimaeraEmoji })[] =>
  // The capture group makes every odd part an emoji name.
  text
    .split(EMOJI_IN_TEXT)
    .map((part, i) => (i % 2 ? { emoji: part as ChimaeraEmoji } : part))
    .filter((part) => part !== "");

/** Stands in for an emoji where only a real one is understood. */
export const plainEmojis = (text: string) =>
  text.replace(EMOJI_IN_TEXT, "\u{1F981}");

export const emojiNode = (emoji: ChimaeraEmoji): TextTreeNode => ({
  type: "emoji",
  data: {
    hName: "span",
    hProperties: {
      className: `friends__emoji friends__emoji--${emoji}`,
      role: "img",
      ariaLabel: emoji,
    },
  },
  children: [],
});

/** remark plugin: draws `:name:`. */
export function remarkEmojis() {
  return (tree: TextTreeNode) =>
    splitTextNodes(tree, (value) =>
      splitEmojis(value).map((part) =>
        typeof part === "string"
          ? { type: "text", value: part }
          : emojiNode(part.emoji)
      )
    );
}
