/** Mod manager (Rust side: src-tauri/src/mods). */
export interface ModSupport {
  community: string;
  name: string;
}

export interface InstalledMod {
  id: string;
  version: string;
  enabled: boolean;
  name: string | null;
  owner: string | null;
  description: string | null;
  icon: string | null;
  url: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  isLoader: boolean;
  /** Other mod ids that ship the same files; the one lower in the list wins. */
  conflicts: string[];
}

/** "chimaera": the game loads this profile; "other": another manager (Gale) owns the game folder. */
export type ModStatus = "chimaera" | "disabled" | "other" | "none";

export interface ModOverview {
  community: string;
  gameName: string;
  profile: string;
  profiles: string[];
  profilePath: string;
  gameFolder: string | null;
  status: ModStatus;
  mods: InstalledMod[];
  galeProfiles: { name: string; mods: number }[];
  /** No Thunderstore list cached yet; update info fills in after the first download. */
  indexPending: boolean;
  /** Nexus games: the Nexus Mods app is installed, so its loadout can be imported. */
  nexusApp?: boolean;
  /** Stardew only: SMAPI in the game folder, and the Steam launch options it needs (Windows). */
  smapi?: { installed: boolean; launchLine: string | null } | null;
  /** Set by the Nexus app import: mods it had no files for. */
  importSkipped?: string[];
}

export interface ModHealthIssue {
  severity: "error" | "warning" | "info";
  title: string;
  detail: string;
  url: string | null;
}

export interface ModSearchResult {
  fullName: string;
  owner: string;
  name: string;
  url: string;
  version: string;
  description: string;
  icon: string;
  downloads: number;
  rating: number;
  categories: string[];
  dependencies: string[];
  updated: string | null;
  created?: string | null;
  fileSize: number | null;
  deprecated: boolean;
  installed: boolean;
}

export type ModSort =
  | "relevance"
  | "downloads"
  | "rating"
  | "updated"
  | "created"
  | "name";

export interface ModSearchOptions {
  query: string;
  sort: ModSort;
  categories: string[];
  deprecated: boolean;
  offset: number;
  limit: number;
}

export interface ModSearchResponse {
  results: ModSearchResult[];
  total: number;
  categories: { name: string; count: number }[];
}

export interface ModDetails extends ModSearchResult {
  /** README rendered to HTML on the Rust side (raw HTML escaped, http(s) links only); null offline. */
  readme: string | null;
  installedVersion: string | null;
}

/** The signed-in Nexus account behind the saved personal API key. */
export interface NexusAccount {
  name: string;
  userId: number;
  isPremium: boolean;
  /** Daily API calls left, or -1 before a keyed call has answered. */
  dailyRemaining: number;
}
