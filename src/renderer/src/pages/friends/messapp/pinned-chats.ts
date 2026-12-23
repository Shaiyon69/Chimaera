import { readIds, writeIds } from "./id-list";

const pinnedKey = (userId: string) => `messapp-pinned:${userId}`;

export const readPinned = (userId: string) => readIds(pinnedKey(userId));

/** Pins the chat (a friend's id or a group's), or unpins it. */
export const togglePinned = (userId: string, id: string) => {
  const pinned = readPinned(userId);
  return writeIds(
    pinnedKey(userId),
    pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id]
  );
};
