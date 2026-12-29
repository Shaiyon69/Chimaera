export const RELEASE_LIST =
  "https://shaiyon69.github.io/Skibidevs/data/releases.json";
export const SKIBIDEVS_PAGE =
  "https://shaiyon69.github.io/Skibidevs/apptic/?app=chimaera";

const RELEASE_FILES =
  "https://github.com/Shaiyon69/Skibidevs/releases/download/";

export const SYSTEMS = ["windows", "linux", "android"] as const;
export type System = (typeof SYSTEMS)[number];

// Keep the same as the "chimaera" entry in Skibidevs data/apptic.json.
const RELEASES_KEY = "Shaiyon69/Skibidevs:chimaera-";
const FILE_PATTERNS: Record<System, RegExp> = {
  windows: /^Chimaera-Setup\.exe$/i,
  linux: /^chimaera-.*\.AppImage$/i,
  android: /^chimaera-.*\.apk$/i,
};

interface Release {
  tag: string;
  assets: ({ name?: unknown; url?: unknown } | null)[];
}

export interface Downloads {
  /** null when the list has no usable version. */
  version: string | null;
  links: Record<System, string>;
}

const isRelease = (item: Partial<Release> | null): item is Release =>
  typeof item?.tag === "string" && Array.isArray(item.assets);

/** Reads the list Skibidevs publishes. Anything missing or odd links to its Chimaera page. */
export function newestDownloads(list: unknown): Downloads {
  const listed = (list as { releases?: Record<string, unknown> } | null)
    ?.releases?.[RELEASES_KEY];
  const [newest] = (Array.isArray(listed) ? listed : [])
    .filter(isRelease)
    .sort((a, b) => b.tag.localeCompare(a.tag, "en", { numeric: true }));

  const linkFor = (system: System) => {
    const url = newest?.assets.find(
      (file) =>
        typeof file?.name === "string" && FILE_PATTERNS[system].test(file.name)
    )?.url;
    return typeof url === "string" && url.startsWith(RELEASE_FILES)
      ? url
      : SKIBIDEVS_PAGE;
  };

  return {
    version: newest?.tag.replace(/^v/, "") ?? null,
    links: {
      windows: linkFor("windows"),
      linux: linkFor("linux"),
      android: linkFor("android"),
    },
  };
}
