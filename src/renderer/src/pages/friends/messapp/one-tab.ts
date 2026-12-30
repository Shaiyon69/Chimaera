// One tab of a browser holds an account's chats. Website only. The chat worker holds the lock, the
// pages talk over a channel with the same name.

export const lockName = (uid: string) => `chimaera-chat:${uid}`;

const ASK_EVERY_MS = 500;
const ANSWER_MS = 3000;
// The answer came, so the other tab is only finishing, such as a large file.
const FINISH_MS = 60_000;

/** Calls `leave` when another tab wants the chats. It returns false while this tab cannot leave yet. */
export const onAskedToLeave = (uid: string, leave: () => boolean) => {
  const channel = new BroadcastChannel(lockName(uid));
  channel.onmessage = ({ data }) => {
    if (data === "leave" && leave()) channel.postMessage("leaving");
  };
  return () => channel.close();
};

/**
 * Asks the tab that holds the chats to let go, and waits until it did. False when it does not
 * answer. Never takes the lock by force: two holders could use a message key twice. `whileFree` runs
 * before any tab can open them again.
 */
export const takeFromOtherTab = async (
  uid: string,
  whileFree: () => void | Promise<void> = () => {},
  locks: Pick<LockManager, "request"> = navigator.locks,
  answerMs = ANSWER_MS
): Promise<boolean> => {
  const channel = new BroadcastChannel(lockName(uid));
  const waiting = new AbortController();
  const giveUp = () => waiting.abort();
  let timer = setTimeout(giveUp, answerMs);
  const ask = () => channel.postMessage("leave");
  // Again and again, because a tab that is still opening its chats does not answer.
  const asking = setInterval(ask, ASK_EVERY_MS);
  let answered = false;
  channel.onmessage = ({ data }) => {
    if (data !== "leaving" || answered) return;
    answered = true;
    clearInterval(asking);
    clearTimeout(timer);
    timer = setTimeout(giveUp, FINISH_MS);
  };
  ask();
  try {
    await locks.request(lockName(uid), { signal: waiting.signal }, whileFree);
    return true;
  } catch (error) {
    if (waiting.signal.aborted) return false;
    throw error;
  } finally {
    clearInterval(asking);
    clearTimeout(timer);
    channel.close();
  }
};
