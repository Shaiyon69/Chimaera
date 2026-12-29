// The Admin section builds the link and the website's invite page reads it back.
// The website build is small and separate, so this file imports nothing.

const PAGE = "https://chimaera-app.vercel.app/join";

/** The token sits after the #, so a browser never sends it to a web server. */
export const inviteLink = (token: string) => `${PAGE}#invite=${token}`;

/** The token in an opened link or its hash, or null when the link is broken. */
export const inviteToken = (link: string) =>
  /#invite=([A-Za-z0-9_-]{43})$/.exec(link)?.[1] ?? null;
