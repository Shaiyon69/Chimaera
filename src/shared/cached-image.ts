/** Scheme served by the main process from a disk cache of catalogue images. */
export const CACHED_IMAGE_SCHEME = "cached-image";

/**
 * Routes a remote catalogue image through the local disk cache, so it renders
 * offline once seen. Local, data and other non-http(s) URLs pass through.
 */
export const cachedImage = <T extends string | null | undefined>(url: T): T => {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return url;
  // Already one of the app's own addresses on Windows and Android.
  if (/^https?:\/\/[\w-]+\.localhost\//i.test(url)) return url;
  // Tauri serves custom schemes at a per-platform URL (http://cached-image.localhost/ on Windows).
  const tauri = (
    globalThis as {
      __TAURI_INTERNALS__?: {
        convertFileSrc: (path: string, protocol: string) => string;
      };
    }
  ).__TAURI_INTERNALS__;
  // A website has no disk cache but the browser's own.
  const { platform } =
    (globalThis as { __CHIMAERA_PROCESS__?: { platform?: string } })
      .__CHIMAERA_PROCESS__ ?? {};
  if (platform === "web") return url;
  if (tauri) return tauri.convertFileSrc(url, CACHED_IMAGE_SCHEME) as T;
  return `${CACHED_IMAGE_SCHEME}:${encodeURIComponent(url)}` as T;
};

/**
 * `cachedImage` with its short side scaled down to `size` CSS pixels. WebKitGTK
 * shrinks large icons with jagged edges and stalls while it decodes 4K hero art,
 * so the Rust side does it.
 */
export const iconImage = <T extends string | null | undefined>(
  url: T,
  size: number
): T => {
  const cached = cachedImage(url);
  if (!cached || cached === url) return url;
  const pixels = Math.ceil(size * (globalThis.devicePixelRatio || 1));
  return `${cached}?size=${pixels}` as T;
};

/** The original URL of a `cached-image:` URL, or null if it is not one. */
export const parseCachedImageUrl = (url: string): string | null => {
  const prefix = `${CACHED_IMAGE_SCHEME}:`;
  if (!url.startsWith(prefix)) return null;
  try {
    const original = decodeURIComponent(url.slice(prefix.length));
    return /^https?:\/\//i.test(original) ? original : null;
  } catch {
    return null;
  }
};
