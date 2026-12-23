import { splitEmojis } from "./messapp/emoji-core";

/** Plain text with Chimaera's emojis drawn in it. */
export function EmojiText({ text }: Readonly<{ text: string }>) {
  return splitEmojis(text).map((part, i) =>
    typeof part === "string" ? (
      part
    ) : (
      <span
        // Drawn from the text, so a place never changes without the text.
        // eslint-disable-next-line react/no-array-index-key
        key={i}
        className={`friends__emoji friends__emoji--${part.emoji}`}
        role="img"
        aria-label={part.emoji}
      />
    )
  );
}
