/* Messages hidden with "Hide for me" stay on the server; only this device
   skips them, the same as MESSAPP's own hide. Ids only, never message text. */
const hiddenKey = (userId: string) => `messapp-hidden:${userId}`;

export const readHidden = (userId: string): string[] => {
  try {
    const ids = JSON.parse(localStorage.getItem(hiddenKey(userId)) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

export const hideMessage = (userId: string, id: string): string[] => {
  const ids = [...new Set([...readHidden(userId), id])];
  try {
    localStorage.setItem(hiddenKey(userId), JSON.stringify(ids));
  } catch {
    // Storage off: the message stays hidden until the chat is reopened.
  }
  return ids;
};
