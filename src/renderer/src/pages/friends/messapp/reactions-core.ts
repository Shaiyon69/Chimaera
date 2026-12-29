export interface MessageReaction {
  profile_id: string;
  emoji: string;
}

/** The same six, in the same order, as MESSAPP's quick reactions. */
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "😡", "👍"];

/** What the picker offers; any other emoji can be typed. */
export const REACTION_CHOICES = [
  ...["❤️", "😂", "😮", "😢", "😡", "👍", "👎", "👏"],
  ...["🔥", "🎉", "💯", "✅", "👀", "🙏", "💪", "🤝"],
  ...["😍", "🥰", "😘", "😊", "😎", "🤩", "🥳", "😉"],
  ...["🤣", "😅", "😭", "🥺", "😱", "🤯", "😴", "🤔"],
  ...["🙄", "😬", "🤡", "💀", "💩", "👻", "🤮", "😤"],
  ...["🎮", "🏆", "⚔️", "🐐", "🦁", "🐍", "⭐", "💔"],
];

/** The emoji when `text` is exactly one. */
export const asEmoji = (text: string): string | null => {
  const emoji = text.trim();
  if (!/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})/u.test(emoji))
    return null;
  return [...new Intl.Segmenter().segment(emoji)].length === 1 ? emoji : null;
};

/** What was saved, or the usual six when that is not six different emojis. */
export const savedQuickReactions = (saved: string[]) =>
  saved.length === QUICK_REACTIONS.length &&
  new Set(saved).size === saved.length &&
  saved.every(asEmoji)
    ? saved
    : QUICK_REACTIONS;

/** Puts `emoji` at `place`; one that is already in the row trades places. */
export const replaceQuickReaction = (
  quick: string[],
  place: number,
  emoji: string
) =>
  quick.map((old, index) => {
    if (index === place) return emoji;
    return old === emoji ? quick[place] : old;
  });

/** One chip per emoji, in the order each was first used. */
export const groupReactions = (reactions: MessageReaction[], myId: string) => {
  const chips = new Map<string, { count: number; mine: boolean }>();
  for (const { emoji, profile_id } of reactions) {
    const chip = chips.get(emoji) ?? { count: 0, mine: false };
    chips.set(emoji, {
      count: chip.count + 1,
      mine: chip.mine || profile_id === myId,
    });
  }
  return [...chips].map(([emoji, chip]) => ({ emoji, ...chip }));
};

/** A person has one reaction per message: the same emoji again clears it, another replaces it. */
export const nextReaction = (
  reactions: MessageReaction[],
  myId: string,
  emoji: string
): string | null =>
  reactions.some((r) => r.profile_id === myId && r.emoji === emoji)
    ? null
    : emoji;

export const withReaction = (
  reactions: MessageReaction[],
  myId: string,
  emoji: string | null
): MessageReaction[] => [
  ...reactions.filter((r) => r.profile_id !== myId),
  ...(emoji ? [{ profile_id: myId, emoji }] : []),
];
