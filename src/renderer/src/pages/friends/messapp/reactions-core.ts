export interface MessageReaction {
  profile_id: string;
  emoji: string;
}

/** The same six, in the same order, as MESSAPP's quick reactions. */
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "😡", "👍"];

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
