/* Small per-user lists kept on this device: hidden messages, pinned chats. Ids only, never text. */
export const readIds = (key: string): string[] => {
  try {
    const ids = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

export const writeIds = (key: string, ids: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Storage off: the change lasts until the page is reopened.
  }
  return ids;
};
