import { takeFromOtherTab } from "../../renderer/src/pages/friends/messapp/one-tab";
import { saveSecrets } from "./secrets";

const TRIES = 20;
const TRY_EVERY_MS = 100;

/** The name in src-tauri/chat-web/src/storage.rs. */
const removeDatabase = async (uid: string) => {
  const root = await navigator.storage.getDirectory();
  for (let tries = 1; ; tries++) {
    try {
      return await root.removeEntry(`chat-${uid}`, { recursive: true });
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError")
        return;
      // A worker that just ended keeps its files open for a moment.
      if (tries === TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, TRY_EVERY_MS));
    }
  }
};

/**
 * Deletes the account's messages and keys from this browser. The page's own worker must have been
 * told to end. False when another tab has them open and does not answer: its database stays, but
 * nothing opens it without the keys.
 */
export const wipeChat = async (uid: string) => {
  await saveSecrets(uid, undefined);
  return takeFromOtherTab(uid, async () => {
    // The tab that let go may have saved them once more.
    await saveSecrets(uid, undefined);
    await removeDatabase(uid);
  });
};
