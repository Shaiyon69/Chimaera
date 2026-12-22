export interface PaletteEntry {
  id: string;
  label: string;
}

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// 0 starts the label, 1 starts a word, 2 sits inside one; null when a typed word is missing.
const score = (label: string, words: string[]) => {
  const text = fold(label);
  if (!words.every((word) => text.includes(word))) return null;
  if (text.startsWith(words[0])) return 0;
  return text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(words[0]))
    ? 1
    : 2;
};

/** Entries matching every typed word, best first; ties keep the incoming order. */
export const searchEntries = <T extends PaletteEntry>(
  entries: T[],
  query: string,
  limit: number
): T[] => {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries.slice(0, limit);
  return entries
    .flatMap((entry) => {
      const rank = score(entry.label, words);
      return rank === null ? [] : [{ entry, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ entry }) => entry);
};
