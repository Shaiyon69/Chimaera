/** A muted chat stays quiet, unless someone in it mentions you. */
export const announces = (muted: boolean, action: string) =>
  !muted || action === "mentioned_you";

/** Whether any unread chat should light the nav dock. */
export const hasLoudUnread = (unread: ReadonlySet<string>, muted: string[]) =>
  [...unread].some((peer) => !muted.includes(peer));
