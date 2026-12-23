import { emojiNode, splitEmojis } from "./emoji-core.js";
import { splitTextNodes, type TextTreeNode } from "./markdown-core.js";

/*
 * Message effects, carried as markup in the text, in the same form MessApp writes, so they pass
 * through encryption, edits and backups untouched:
 *   `{shake|some words}` moves those words
 *   `{!slam} rest` plays once for the whole message
 */
export const WORD_EFFECTS = [
  "big",
  "small",
  "shake",
  "nod",
  "explode",
  "ripple",
  "bloom",
  "jitter",
] as const;
export const BUBBLE_EFFECTS = ["slam", "loud", "gentle"] as const;
export const SCREEN_EFFECTS = [
  "confetti",
  "balloons",
  "fireworks",
  "lasers",
  "love",
  "celebration",
] as const;

export type WordEffect = (typeof WORD_EFFECTS)[number];
export type BubbleEffect = (typeof BUBBLE_EFFECTS)[number];
export type ScreenEffectName = (typeof SCREEN_EFFECTS)[number];
export type MessageEffect = BubbleEffect | ScreenEffectName;

// These move letter by letter; the rest move the words as one piece.
const LETTER_EFFECTS = new Set(["explode", "ripple", "bloom", "jitter"]);

const PREFIX = new RegExp(
  `^\\{!(${[...BUBBLE_EFFECTS, ...SCREEN_EFFECTS].join("|")})\\} ?`
);
const WORD_IN_TEXT = new RegExp(
  `\\{(${WORD_EFFECTS.join("|")})\\|([^{}|\\n]{1,200})\\}`,
  "g"
);

export const isScreenEffect = (
  effect: MessageEffect | null
): effect is ScreenEffectName =>
  (SCREEN_EFFECTS as readonly (string | null)[]).includes(effect);

/** Splits a leading `{!effect}` off the text. With no message after it, it stays as text. */
export const parseMessageEffect = (
  text: string
): { effect: MessageEffect | null; text: string } => {
  const match = PREFIX.exec(text);
  const rest = match ? text.slice(match[0].length) : text;
  if (!match || !rest.trim()) return { effect: null, text };
  return { effect: match[1] as MessageEffect, text: rest };
};

// Saying one of these plays the effect with no markup. The lunar new year comes first, or the
// plain one would win.
const KEYWORD_EFFECTS: [RegExp, ScreenEffectName][] = [
  [/\bhappy (lunar|chinese) new year\b/i, "celebration"],
  [/\bhappy new year\b/i, "fireworks"],
  [/\bhappy (birthday|bday)\b/i, "balloons"],
  [/\bcongrat(s|ulations)\b/i, "confetti"],
  [/\bpew ?pew\b/i, "lasers"],
];

export const effectOf = (text: string): MessageEffect | null =>
  parseMessageEffect(text).effect ??
  KEYWORD_EFFECTS.find(([phrase]) => phrase.test(text))?.[1] ??
  null;

/** The text without markup, for previews, search and copying. */
export const stripEffects = (text: string) =>
  parseMessageEffect(text).text.replace(WORD_IN_TEXT, "$2");

/** Puts a message effect in front of a draft, in place of the one it had. */
export const applyMessageEffect = (draft: string, effect: MessageEffect) =>
  `{!${effect}} ${draft.replace(PREFIX, "")}`;

/** Wraps the selection in a word effect, or the whole draft when nothing is selected. */
export const applyWordEffect = (
  draft: string,
  start: number,
  end: number,
  effect: WordEffect
) => {
  const from = start === end ? (PREFIX.exec(draft)?.[0].length ?? 0) : start;
  const to = start === end ? draft.length : end;
  // Effects do not nest, and these characters would end the markup early.
  const words = stripEffects(draft.slice(from, to))
    .replace(/[{}|\n]/g, " ")
    .trim();
  if (!words) return draft;
  return `${draft.slice(0, from)}{${effect}|${words}}${draft.slice(to)}`;
};

const FRESH_MS = 10_000;
// StrictMode runs state initializers twice, one right after the other; both get the answer.
const SAME_MOUNT_MS = 50;
const claimed = new Map<string, number>();

/** True once for a message that was just sent, so its effect does not play again on a redraw. */
export const claimFreshEffect = (
  message: { sender: string; text: string; createdAt: string },
  now = Date.now()
) => {
  // Either way round: the sender's clock can run ahead.
  if (Math.abs(now - Date.parse(message.createdAt)) > FRESH_MS) return false;
  for (const [key, at] of claimed) {
    if (now - at > 2 * FRESH_MS) claimed.delete(key);
  }
  // Not by id: a sent message swaps its local id for the server's.
  const key = `${message.sender}|${message.text}`;
  const at = claimed.get(key);
  if (at !== undefined) return now - at < SAME_MOUNT_MS;
  claimed.set(key, now);
  return true;
};

const span = (
  hProperties: Record<string, unknown>,
  children: TextTreeNode[]
): TextTreeNode => ({
  type: "effect",
  data: { hName: "span", hProperties },
  children,
});

/** remark plugin: turns `{effect|words}` into moving words. */
export function remarkWordEffects() {
  return (tree: TextTreeNode) =>
    splitTextNodes(tree, (value) => {
      const parts: TextTreeNode[] = [];
      let cursor = 0;
      for (const match of value.matchAll(WORD_IN_TEXT)) {
        const [markup, effect, words] = match;
        const text = { type: "text", value: words };
        const className = `friends__fx friends__fx--${effect}`;
        parts.push({ type: "text", value: value.slice(cursor, match.index) });
        if (LETTER_EFFECTS.has(effect)) {
          // Screen readers get the words whole, not letter by letter.
          parts.push(
            span({ className: "friends__sr-only" }, [text]),
            span(
              { className, ariaHidden: "true" },
              splitEmojis(words)
                .flatMap((part) =>
                  typeof part === "string"
                    ? [...part].map((value) => ({ type: "text", value }))
                    : [emojiNode(part.emoji)]
                )
                .map((letter, i) => span({ style: `--i: ${i}` }, [letter]))
            )
          );
        } else {
          parts.push(span({ className }, [text]));
        }
        cursor = match.index + markup.length;
      }
      if (!parts.length) return null;
      parts.push({ type: "text", value: value.slice(cursor) });
      return parts.filter((part) => part.value !== "");
    });
}
