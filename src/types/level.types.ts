import type { Downloader } from "@shared";
import type { GameShop } from "./game.types";
import type { DownloadStatus } from "./download.types";
import type { ClassicsDisc } from "./emulator.types";

export type SubscriptionStatus = "active" | "pending" | "cancelled";

export interface Subscription {
  id: string;
  status: SubscriptionStatus;
  plan: { id: string; name: string };
  expiresAt: string | null;
  paymentMethod: "pix" | "paypal";
}

export interface Auth {
  accessToken: string;
  refreshToken: string;
  tokenExpirationTimestamp: number;
  workwondersJwt: string;
}

export interface User {
  id: string;
  displayName: string;
  profileImageUrl: string | null;
  backgroundImageUrl: string | null;
  subscription: Subscription | null;
}

export type LauncherId =
  | "epic"
  | "gog"
  | "ubisoft"
  | "amazon"
  | "humble"
  | "battlenet"
  | "rockstar"
  | "xbox";

export type ExternalLaunch =
  | { kind: "uri"; uri: string }
  | { kind: "exe"; path: string; args: string[] };

export interface DetectedLauncherGame {
  launcher: LauncherId;
  id: string;
  objectId: string;
  title: string;
  installDir: string;
  exePath: string | null;
  externalLaunch: ExternalLaunch | null;
  imported: boolean;
}

/** A copy of the same game under another key, folded into the winning library entry. */
export interface LinkedGame {
  id: string;
  shop: GameShop;
  objectId: string;
  launcher: LauncherId | "steam" | null;
  executablePath: string | null;
}

export type BacklogStatus = "playing" | "finished" | "dropped";

/** One recorded play session; `title` is null once the game has left the store. */
export interface PlaySession {
  gameKey: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  title: string | null;
}

export interface SteamNewsItem {
  id: string;
  title: string;
  url: string;
  publishedAt: number;
  summary: string;
  isPatchNotes: boolean;
}

export interface Game {
  title: string;
  iconUrl: string | null;
  libraryHeroImageUrl: string | null;
  logoImageUrl: string | null;
  customIconUrl?: string | null;
  customLogoImageUrl?: string | null;
  customHeroImageUrl?: string | null;
  customCoverImageUrl?: string | null;
  originalIconPath?: string | null;
  originalLogoPath?: string | null;
  originalHeroPath?: string | null;
  customOriginalIconPath?: string | null;
  customOriginalLogoPath?: string | null;
  customOriginalHeroPath?: string | null;
  customOriginalCoverPath?: string | null;
  playTimeInMilliseconds: number;
  steamPlayTimeInMilliseconds?: number;
  gogPlayTimeInMilliseconds?: number;
  epicPlayTimeInMilliseconds?: number;
  hasActiveSteamImport?: boolean;
  enableHydraPlaytimeTracking?: boolean;
  unsyncedDeltaPlayTimeInMilliseconds?: number;
  lastTimePlayed: Date | null;
  addedToLibraryAt?: Date | null;
  objectId: string;
  shop: GameShop;
  remoteId: string | null;
  source?: "hydra" | "steam";
  collectionIds?: string[];
  isDeleted: boolean;
  winePrefixPath?: string | null;
  protonPath?: string | null;
  executablePath?: string | null;
  executablePathUpdatedAt?: Date | null;
  trackingExecutablePaths?: string[] | null;
  trackingExecutablePathsUpdatedAt?: Date | null;
  launchOptions?: string | null;
  /** Steam appid a custom game is tied to, so its achievements are found. */
  steamAppId?: string | null;
  autoRunMangohud?: boolean | null;
  autoRunGamemode?: boolean | null;
  favorite?: boolean;
  isHiddenFromOthers?: boolean;
  isConcealed?: boolean;
  isPinned?: boolean;
  backlogStatus?: BacklogStatus | null;
  achievementCount?: number;
  unlockedAchievementCount?: number;
  reportedUnlockedAchievementCount?: number;
  pinnedDate?: Date | null;
  automaticCloudSync?: boolean;
  hasManuallyUpdatedPlaytime?: boolean;
  newDownloadOptionsCount?: number;
  installedSizeInBytes?: number | null;
  installerSizeInBytes?: number | null;
  steamShortcutAppId?: number;
  platform?: string | null;
  discs?: ClassicsDisc[];
  selectedDiscPath?: string | null;
  dontAskDiscSelection?: boolean;
  romSizeBytes?: number | null;
  launcher?: LauncherId;
  launcherGameId?: string;
  externalLaunch?: ExternalLaunch | null;
  /** Set by "Show copies separately": the library never groups this record. */
  dedupeExcluded?: boolean;
  /** Only on the winner of a group, from getLibrary and getGameByObjectId. */
  linkedGames?: LinkedGame[];
}

export interface DownloadFile {
  index: number;
  path: string;
  size: number;
  bytesDownloaded: number;
  completed: boolean;
}

export interface Download {
  shop: GameShop;
  objectId: string;
  uri: string;
  /** Ordered part URIs of a multi-part hoster download. `uri` is the first part. */
  parts?: string[];
  folderName: string | null;
  downloadPath: string;
  progress: number;
  downloader: Downloader;
  bytesDownloaded: number;
  fileSize: number | null;
  shouldSeed: boolean;
  status: DownloadStatus | null;
  queued: boolean;
  pinnedToHero?: boolean;
  timestamp: number;
  extracting: boolean;
  extractionProgress?: number;
  installerLaunched?: boolean;
  installerRunning?: boolean;
  installerStartedAt?: number;
  installerPath?: string;
  hasInstaller?: boolean;
  sourceArchiveName?: string;
  automaticallyExtract: boolean;
  automaticallyDeleteArchiveFiles: boolean;
  fileIndices?: number[];
  files?: DownloadFile[];
  selectedFilesSize?: number | null;
  realDebridTorrentId?: string;
  awaitingDebrid?: boolean;
  debridAutoResume?: boolean;
  debridQueueOnly?: boolean;
  debridQueuePosition?: number;
  debridPreparationDeadline?: number;
  customTrackers?: string[];
}

export interface DownloadLayoutState {
  version: 1;
  queueOrder: string[];
  pausedOrder: string[];
}

export type AchievementCustomNotificationPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export type BigPictureDiagnosticsPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export interface DownloadDirectoryPreference {
  path: string;
  createdAt: string;
  source: "manual" | "auto";
}

/** What Chimaera asks Discord to show; Rust checks every field. */
export interface RichPresenceActivity {
  appId: string;
  details?: string | null;
  state?: string | null;
  largeImage?: string | null;
  largeText?: string | null;
  smallImage?: string | null;
  smallText?: string | null;
  /** Epoch ms; Discord shows the time elapsed since. */
  startedAt?: number | null;
}

export interface UserPreferences {
  downloadsPath?: string | null;
  defaultWinePrefixPath?: string | null;
  downloadDirectories?: DownloadDirectoryPreference[];
  optionalDownloadsPaths?: string[];
  ggDealsApiKey?: string | null;
  language?: string;
  realDebridApiToken?: string | null;
  premiumizeApiToken?: string | null;
  allDebridApiToken?: string | null;
  torBoxApiToken?: string | null;
  retroAchievementsWebApiKey?: string | null;
  retroAchievementsUsername?: string | null;
  preferQuitInsteadOfHiding?: boolean;
  runAtStartup?: boolean;
  startMinimized?: boolean;
  launchToLibraryPage?: boolean;
  bigPictureLaunchToLibraryPage?: boolean;
  launchInBigPicture?: boolean;
  disableNsfwAlert?: boolean;
  enableAutoInstall?: boolean;
  seedAfterDownloadComplete?: boolean;
  showHiddenAchievementsDescription?: boolean;
  showDownloadSpeedInMegabits?: boolean;
  downloadNotificationsEnabled?: boolean;
  repackUpdatesNotificationsEnabled?: boolean;
  achievementNotificationsEnabled?: boolean;
  achievementCustomNotificationsEnabled?: boolean;
  achievementCustomNotificationPosition?: AchievementCustomNotificationPosition;
  achievementSoundVolume?: number;
  friendRequestNotificationsEnabled?: boolean;
  friendStartGameNotificationsEnabled?: boolean;
  wishlistDiscountNotificationsEnabled?: boolean;
  ownedDiscountNotificationsEnabled?: boolean;
  /** Two-letter Steam store country, chosen by the user; unset follows the Steam account. */
  priceRegion?: string;
  showDownloadSpeedInMegabytes?: boolean;
  extractFilesByDefault?: boolean;
  optiscalerNightly?: boolean;
  /** Legacy single path; read as the exact path when `optiscalerFsr4ExactPath` is unset. */
  optiscalerFsr4DllPath?: string | null;
  optiscalerFsr4ExactPath?: string | null;
  optiscalerFsr4LossyPath?: string | null;
  optiscalerFsr4Variant?: "exact" | "lossy";
  optiscalerFsr4Gpu?: "auto" | "native" | "desktop" | "igpu";
  deleteArchiveFilesAfterExtractionByDefault?: boolean;
  enableSteamAchievements?: boolean;
  enableAchievementSouvenirs?: boolean;
  achievementScreenshotsPath?: string;
  /** Windows only. Unset uses Ctrl+F10; empty turns it off. */
  screenshotHotkey?: string;
  /** Windows only. Unset uses Ctrl+F9; empty turns it off. */
  overlayHotkey?: string;
  /** Calls and new messages over a running game; on unless set to false. */
  overlayHud?: boolean;
  autoplayGameTrailers?: boolean;
  hideToTrayOnGameStart?: boolean;
  /** Lets the user's phone start and install games here; off unless set to true. */
  allowRemoteControl?: boolean;
  /** Discord Rich Presence; on unless set to false. */
  discordRichPresence?: boolean;
  /** Own Discord app id; empty uses Chimaera's shared app. */
  discordAppId?: string | null;
  /** Presence line templates; null uses the defaults. */
  richPresenceDetails?: string | null;
  richPresenceState?: string | null;
  /** "Browsing the library" while no game runs; on unless set to false. */
  richPresenceIdle?: boolean;
  enableNewDownloadOptionsBadges?: boolean;
  createStartMenuShortcut?: boolean;
  bigPictureSoundsEnabled?: boolean;
  bigPictureVirtualKeyboardEnabled?: boolean;
  bigPictureDiagnosticsEnabled?: boolean;
  bigPictureDiagnosticsPosition?: BigPictureDiagnosticsPosition;
  maxDownloadSpeedBytesPerSecond?: number | null;
  torrentNetworkInterface?: string | null;
  globalTrackers?: string[];
  appendGlobalTrackers?: boolean;
  globalTrackersUrl?: string;
  appendGlobalTrackersUrl?: boolean;
  defaultProtonPath?: string | null;
  autoRunMangohud?: boolean;
  autoRunGamemode?: boolean;
  hideClassicsBookmark?: boolean;
  classicsUseHeroLayout?: boolean;
  hideLibraryGameBadges?: boolean;
  hideLibraryReadySizeBadges?: boolean;
  hideLibraryClassicsBadges?: boolean;
  hideSteamLibraryBadges?: boolean;
  hideLibraryAchievementProgress?: boolean;
  autoplayAnimatedArtwork?: boolean;
  persistFiltersAndSorting?: boolean;
}

export interface NetworkInterface {
  name: string;
  addresses: string[];
}

export interface ScreenState {
  x?: number;
  y?: number;
  height: number;
  width: number;
  isMaximized: boolean;
}
