// KLIPY's media delivery hosts: https://docs.klipy.com/network-requirements (read 2026-12-29).
const MEDIA_ROOTS = [
  "https://static.klipy.com/",
  "https://static1.klipy.com/",
  "https://static2.klipy.com/",
];

/**
 * The address to show when a message's whole text is a GIF on KLIPY's media hosts, else null.
 * A sender picks this text, so nothing but these hosts may ever be loaded because of it.
 */
export function klipyGif(text: string | null | undefined): string | null {
  if (!text) return null;
  try {
    // Parsing rewrites spaces, ports and other odd forms, which a picked GIF never has.
    if (new URL(text).href !== text) return null;
    // Up to the slash, so sign-in details or a longer host name can't pass.
    return MEDIA_ROOTS.some((root) => text.startsWith(root)) ? text : null;
  } catch {
    return null;
  }
}
