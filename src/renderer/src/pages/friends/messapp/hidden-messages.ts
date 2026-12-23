import { readIds, writeIds } from "./id-list";

/* Messages hidden with "Hide for me" stay on the server; only this device
   skips them, the same as MESSAPP's own hide. Ids only, never message text. */
const hiddenKey = (userId: string) => `messapp-hidden:${userId}`;

export const readHidden = (userId: string): string[] =>
  readIds(hiddenKey(userId));

export const hideMessage = (userId: string, id: string): string[] =>
  writeIds(hiddenKey(userId), [...new Set([...readHidden(userId), id])]);
