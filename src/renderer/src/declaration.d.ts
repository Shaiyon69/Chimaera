import type { Downloader } from "@shared";
import type {
  SystemPowerAction,
  AppUpdaterEvent,
  GameShop,
  BacklogStatus,
  PlaySession,
  SteamNewsItem,
  ModOverview,
  ModHealthIssue,
  ModDetails,
  ModSearchOptions,
  ModSearchResponse,
  ModSupport,
  NexusAccount,
  FomodChoice,
  FomodRequest,
  LauncherId,
  DetectedLauncherGame,
  Steam250Game,
  DownloadProgress,
  SeedingStatus,
  UserPreferences,
  RichPresenceActivity,
  StartGameDownloadPayload,
  RealDebridUser,
  PremiumizeUser,
  AllDebridUser,
  UserProfile,
  UpdateProfileRequest,
  GameStats,
  UserDetails,
  NotificationSync,
  UserAchievement,
  ComparedAchievements,
  LibraryGame,
  GameRunning,
  TorBoxUser,
  Theme,
  ShortcutLocation,
  Ps2MemcardScanInput,
  Ps2MemcardScanProgress,
  Ps2MemoryCardSaveRecord,
  Ps2ExportResult,
  ShopAssets,
  ShopDetailsWithAssets,
  AchievementCustomNotificationPosition,
  AchievementNotificationInfo,
  AchievementNotificationRequest,
  Game,
  DiskUsage,
  NetworkInterface,
  DownloadSource,
  LocalNotification,
  CataloguePcCheck,
  CatalogueSearchPayload,
  CatalogueSearchResult,
  GamePriceEntry,
  FeaturedCategories,
  WishlistEntry,
  ProtonVersion,
  CreateSteamShortcutOptions,
  TorrentFilesResponse,
  DownloadLayoutState,
  EmulatorConfig,
  EmulatorConfigMap,
  EmulatorSystem,
  EmulatorBinary,
  EmulatorInstallProgress,
  EmulatorInstallResult,
  ResolvedInstallOption,
  DetectedRom,
  RetroArchConfig,
  RetroArchCoreName,
  RetroArchPlatform,
  RetroArchCoreInstallProgress,
  RetroArchCoreInstallResult,
  RetroArchExecutablePreview,
  RetroArchInstallOption,
  RetroArchInstallProgress,
  RetroArchInstallResult,
  EmulationBackup,
  EmulationSavePlatform,
  MemcardFormatState,
  ArtworkAssetType,
  ArtworkKind,
  ArtworkPage,
  GameArtworkSelection,
  GameLauncherStatusPayload,
  CloudSaveConflictResolution,
  AchievementSouvenirSyncCleanupResult,
  AchievementSouvenirSyncDetails,
  AchievementSouvenirSyncRetryResult,
  AchievementSouvenirSyncStatus,
  LibraryScreenshot,
  LocalScreenshot,
  CloudSaveSyncProgressPayload,
  SyncGameCloudSaveResult,
  CloudSaveModalSyncResult,
  SteamIntegrationStatus,
  SteamSyncState,
  SteamSyncFinishedPayload,
  SteamConnectErrorCode,
  GogIntegrationStatus,
  GogSyncState,
  GogSyncFinishedPayload,
  EpicIntegrationStatus,
  EpicSyncState,
  EpicSyncFinishedPayload,
  ExtractionFailure,
} from "@types";
import type {
  CallCommand,
  CallView,
  HudView,
  ScreenPin,
  ScreenWindow,
} from "./pages/friends/messapp/call-view-core";
import type { LinkSignal } from "./pages/friends/messapp/call-link";
import type {
  CallPathEnds,
  CallRelay,
  OpenedCallPath,
} from "./pages/friends/messapp/call-core";

// The chat channels' shapes, global like the rest of window.electron.
declare global {
  interface ChatStatus {
    registered: boolean;
    deviceId: string | null;
    needsRecovery: boolean;
  }

  interface ChatDeviceInfo {
    id: string;
    name: string;
    current: boolean;
    /** A browser, not an installed app. */
    browser: boolean;
  }

  /** Mirrors shaiyon-ratchet's `Content`; Rust validates it. */
  type ChatContent =
    | {
        type: "message";
        text: string;
        reply_to?: string;
        spoiler?: boolean;
        /** Milliseconds since the Unix epoch. */
        expires_at?: number;
        preview?: ChatLinkPreview;
        call?: ChatCallRecord;
        forwarded?: true;
      }
    | {
        type: "edit";
        target: string;
        text: string;
        /** Takes the message away for everyone instead. */
        unsend?: true;
      }
    | {
        type: "reaction";
        target: string;
        emoji: string;
        remove?: boolean;
        /** Pins the message for everyone instead (with `remove`, unpins it). */
        pin?: true;
      };

  /** What the sender's app read from a link in the text; the reader's app fetches nothing. */
  interface ChatLinkPreview {
    /** As typed in the text. */
    url: string;
    title: string;
    description: string;
    site: string;
    /** Base64 of a small JPEG. */
    image?: string;
  }

  interface ChatPreview {
    text: string;
    kind: "message" | "photo" | "gif" | "file" | "attachment";
  }

  interface ChatMessage {
    id: string;
    fromUser: string;
    /** Milliseconds since the Unix epoch. */
    at: number;
    text: string;
    replyTo?: string;
    spoiler: boolean;
    edited: boolean;
    /** Would not decrypt; the resend replaces it. */
    failed: boolean;
    /** Emoji to the users who reacted with it. */
    reactions: Record<string, string[]>;
    /** Absent when there are none. Keys stay in Rust. */
    files?: ChatFileInfo[];
    /** Images on an old-format DM that could not be copied. */
    oldPhotos?: number;
    /** Images on an old-format DM that are still being copied. */
    photosComing?: number;
    /** A group's membership line; the server writes it in plain text. */
    system?: ChatSystemLine;
    /** When it disappears, milliseconds since the Unix epoch. */
    expiresAt?: number;
    preview?: ChatLinkPreview;
    pinned?: boolean;
    call?: ChatCallRecord;
    forwarded?: boolean;
  }

  /** A call that is over; its message's text says the same for older apps. */
  interface ChatCallRecord {
    video: boolean;
    /** How long they talked; absent when nobody answered. */
    seconds?: number;
    /** When it began to ring, milliseconds since the Unix epoch. */
    at: number;
  }

  interface ChatSystemLine {
    kind: "created" | "added" | "removed" | "left";
    /** Whom it happened to; null for "created". */
    target: string | null;
  }

  interface ChatFileUpload {
    /** Base64 of the file. */
    data: string;
    mime: string;
    name: string;
    caption: string;
    replyTo?: string;
    /** Kept across retries, so a file is never posted twice. */
    messageId?: string;
    /** When it disappears, milliseconds since the Unix epoch. */
    expiresAt?: number;
    forwarded?: true;
  }

  interface ChatFileInfo {
    name: string;
    mime: string;
    size: number;
    spoiler: boolean;
  }

  /** How far the browser's page is from each side of the overlay, in CSS pixels. */
  interface OverlayInset {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }

  type OverlayBrowserCommand =
    | { type: "open"; url: string }
    /** Opens the page from the last time, if any. */
    | { type: "resume" }
    /** Ad and tracker blocking, in a new page window that waits for a `place`. */
    | { type: "shield"; on: boolean }
    | { type: "place"; inset: OverlayInset }
    /** `blur` gives the keyboard back to the overlay. `hide` lasts until the next `place`. */
    | { type: "hide" | "back" | "forward" | "reload" | "blur" | "close" };

  interface ChatPeer {
    /** Has the new format set up. */
    ready: boolean;
    verified: boolean;
    keyChanged: boolean;
    /** Verified before and the key changed: sending waits for a choice. */
    blocked: boolean;
  }
}

export interface DriveInfo {
  root: string;
  label: string;
  free: number;
  total: number;
}

declare global {
  interface LocalSaveBackup {
    file: string;
    label: string;
    createdAt: string;
    sizeBytes: number;
    homeDir: string;
    winePrefixPath: string | null;
    hostname: string;
  }

  interface DriveSaveBackup extends LocalSaveBackup {
    driveFileId: string;
  }

  interface GoogleDriveStatus {
    connected: boolean;
    email: string | null;
  }

  interface HydraBackupSection {
    ok: boolean;
    count: number;
    error?: string;
  }

  interface HydraBackupSummary {
    dir: string;
    createdAt: string | null;
    user: { id: string; displayName: string | null } | null;
    sections: Record<string, HydraBackupSection>;
    valid: boolean;
    problems: number;
  }

  interface BundledGameSetup {
    installed: boolean;
  }
}

declare global {
  declare module "*.svg" {
    const content: React.FunctionComponent<React.SVGAttributes<SVGElement>>;
    export default content;
  }

  type FileExplorerEntry = {
    name: string;
    path: string;
    isDirectory: boolean;
    isFile: boolean;
    extension: string;
    size: number;
  };

  type FileExplorerPathInfo = {
    exists: boolean;
    isDirectory: boolean;
    isFile: boolean;
  };

  interface Electron {
    syncGameCloudSave: (
      objectId: string,
      shop: GameShop,
      onProgress?: (progress: CloudSaveSyncProgressPayload) => void
    ) => Promise<SyncGameCloudSaveResult>;
    syncGameCloudSaveFromModal: (
      objectId: string,
      shop: GameShop,
      approvalId: string | null,
      onProgress?: (progress: CloudSaveSyncProgressPayload) => void
    ) => Promise<CloudSaveModalSyncResult>;
    syncCloudSaveAfterCustomPathRebind: (
      objectId: string,
      shop: GameShop,
      rawPath: string,
      onProgress?: (progress: CloudSaveSyncProgressPayload) => void
    ) => Promise<SyncGameCloudSaveResult>;
    resolveCloudSaveConflict: (
      objectId: string,
      shop: GameShop,
      resolution: CloudSaveConflictResolution,
      onProgress?: (progress: CloudSaveSyncProgressPayload) => void
    ) => Promise<SyncGameCloudSaveResult>;
    /* Torrenting */
    startGameDownload: (
      payload: StartGameDownloadPayload
    ) => Promise<{ ok: boolean; error?: string }>;
    addGameToQueue: (
      payload: StartGameDownloadPayload
    ) => Promise<{ ok: boolean; error?: string }>;
    clearCompletedDownloads: () => Promise<number>;
    cancelGameDownload: (shop: GameShop, objectId: string) => Promise<void>;
    pauseGameDownload: (
      shop: GameShop,
      objectId: string,
      confirmed?: boolean
    ) => Promise<boolean>;
    getDownloadPauseWarning: (
      shop: GameShop,
      objectId: string
    ) => Promise<boolean>;
    resumeGameDownload: (
      shop: GameShop,
      objectId: string,
      strategy?: "interruptActive" | "queueIfActive"
    ) => Promise<boolean>;
    pauseGameSeed: (shop: GameShop, objectId: string) => Promise<void>;
    resumeGameSeed: (shop: GameShop, objectId: string) => Promise<void>;
    saveGlobalTrackers: (
      manual: string[],
      url: string | null,
      appendManual: boolean,
      appendUrl: boolean
    ) => Promise<void>;
    updateDownloadQueuePosition: (
      shop: GameShop,
      objectId: string,
      direction: "up" | "down"
    ) => Promise<boolean>;
    setDownloadQueuePosition: (
      shop: GameShop,
      objectId: string,
      targetIndex: number
    ) => Promise<boolean>;
    setPausedDownloadPosition: (
      shop: GameShop,
      objectId: string,
      targetIndex: number
    ) => Promise<boolean>;
    moveDownloadPlacement: (
      shop: GameShop,
      objectId: string,
      targetArea: "hero" | "queue" | "paused",
      targetIndex?: number,
      confirmed?: boolean
    ) => Promise<boolean>;
    getDownloadLayoutState: () => Promise<DownloadLayoutState>;
    onDownloadProgress: (
      cb: (value: DownloadProgress | null) => void
    ) => () => Electron.IpcRenderer;
    onSeedingStatus: (
      cb: (value: SeedingStatus[]) => void
    ) => () => Electron.IpcRenderer;
    onHardDelete: (cb: () => void) => () => Electron.IpcRenderer;
    getTorrentFiles: (
      magnet: string
    ) => Promise<
      { ok: true; data: TorrentFilesResponse } | { ok: false; error: string }
    >;
    getDebridFiles: (
      magnet: string,
      provider: Downloader
    ) => Promise<
      { ok: true; data: TorrentFilesResponse } | { ok: false; error: string }
    >;

    /* Catalogue */
    getGameShopDetails: (
      objectId: string,
      shop: GameShop,
      language: string
    ) => Promise<ShopDetailsWithAssets | null>;
    getGameGenres: (
      games: { shop: GameShop; objectId: string }[],
      language: string
    ) => Promise<Record<string, string[]>>;
    getRandomGame: () => Promise<Steam250Game>;
    getGameStats: (objectId: string, shop: GameShop) => Promise<GameStats>;
    getGameAssets: (
      objectId: string,
      shop: GameShop,
      options?: { forceFresh?: boolean }
    ) => Promise<ShopAssets | null>;
    onUpdateAchievements: (
      objectId: string,
      shop: GameShop,
      cb: (achievements: UserAchievement[]) => void
    ) => () => Electron.IpcRenderer;

    /* Library */
    setGameHydraPlaytimeEnabled: (
      shop: GameShop,
      objectId: string,
      enabled: boolean
    ) => Promise<void>;
    toggleGameMangohud: (
      shop: GameShop,
      objectId: string,
      autoRunMangohud: boolean
    ) => Promise<void>;
    toggleGameGamemode: (
      shop: GameShop,
      objectId: string,
      autoRunGamemode: boolean
    ) => Promise<void>;
    isGamemodeAvailable: () => Promise<boolean>;
    isSteamAppExecutable: (
      appId: string,
      executablePath: string
    ) => Promise<boolean>;
    installGameOnSteam: (steamAppId: string) => Promise<void>;
    /** Runs a command from the user's phone; null once started, else an error code. */
    runRemoteCommand: (
      action: string,
      shop: string,
      objectId: string
    ) => Promise<string | null>;
    isMangohudAvailable: () => Promise<boolean>;
    isWinetricksAvailable: () => Promise<boolean>;
    /** Puts the library saved on the Friends server into the local one; returns how many games changed. */
    restoreLibrary: (
      userId: string,
      rows: unknown[],
      mirror: boolean
    ) => Promise<number>;
    addGameToLibrary: (
      shop: GameShop,
      objectId: string,
      title: string,
      platform?: string | null
    ) => Promise<void>;
    addCustomGameToLibrary: (
      title: string,
      executablePath: string,
      iconUrl?: string,
      logoImageUrl?: string,
      libraryHeroImageUrl?: string
    ) => Promise<Game>;
    detectLauncherGames: () => Promise<DetectedLauncherGame[]>;
    importLauncherGames: (
      selection: { launcher: LauncherId; id: string }[]
    ) => Promise<{ imported: number }>;
    updateCustomGame: (params: {
      shop: GameShop;
      objectId: string;
      title: string;
      iconUrl?: string;
      logoImageUrl?: string;
      libraryHeroImageUrl?: string;
      customCoverImageUrl?: string | null;
      originalIconPath?: string;
      originalLogoPath?: string;
      originalHeroPath?: string;
      customOriginalCoverPath?: string;
    }) => Promise<Game>;
    copyCustomGameAsset: (
      sourcePath: string,
      assetType: "icon" | "logo" | "hero" | "grid"
    ) => Promise<string>;
    downloadGameArtwork: (artworkUrl: string) => Promise<string | null>;
    cleanupUnusedAssets: () => Promise<{
      deletedCount: number;
      errors: string[];
    }>;
    updateGameCustomAssets: (params: {
      shop: GameShop;
      objectId: string;
      title: string;
      customIconUrl?: string | null;
      customLogoImageUrl?: string | null;
      customHeroImageUrl?: string | null;
      customCoverImageUrl?: string | null;
      customOriginalIconPath?: string | null;
      customOriginalLogoPath?: string | null;
      customOriginalHeroPath?: string | null;
      customOriginalCoverPath?: string | null;
      customArtworkIds?: Partial<Record<ArtworkAssetType, number | null>>;
      clearArtworkTypes?: ArtworkAssetType[];
    }) => Promise<Game>;
    getGameArtwork: (
      shop: GameShop,
      objectId: string,
      kind: ArtworkKind,
      page?: number
    ) => Promise<ArtworkPage | null>;
    getCoverPoster: (url: string) => Promise<string | null>;
    getGameArtworkSelection: (
      shop: GameShop,
      objectId: string
    ) => Promise<GameArtworkSelection | null>;
    setGameArtworkSelection: (params: {
      shop: GameShop;
      objectId: string;
      type: ArtworkAssetType;
      url?: string;
      artworkId?: number;
      clear?: boolean;
    }) => Promise<GameArtworkSelection | null>;
    createGameShortcut: (
      shop: GameShop,
      objectId: string,
      location: ShortcutLocation
    ) => Promise<boolean>;
    updateExecutablePath: (
      shop: GameShop,
      objectId: string,
      executablePath: string | null
    ) => Promise<void>;
    updateTrackingExecutablePaths: (
      shop: GameShop,
      objectId: string,
      trackingExecutablePaths: string[]
    ) => Promise<void>;
    addGameToFavorites: (shop: GameShop, objectId: string) => Promise<void>;
    removeGameFromFavorites: (
      shop: GameShop,
      objectId: string
    ) => Promise<void>;
    assignGameToCollection: (
      shop: GameShop,
      objectId: string,
      collectionIds: string[]
    ) => Promise<void>;
    setGameBacklogStatus: (
      shop: GameShop,
      objectId: string,
      status: BacklogStatus | null
    ) => Promise<void>;
    clearNewDownloadOptions: (
      shop: GameShop,
      objectId: string
    ) => Promise<void>;
    toggleGamePin: (
      shop: GameShop,
      objectId: string,
      pinned: boolean
    ) => Promise<void>;
    setGameDedupeExcluded: (
      shop: GameShop,
      objectId: string,
      excluded: boolean
    ) => Promise<void>;
    /** Returns the saved appid, or null when cleared; rejects `invalid-steam-app-id`. */
    updateGameSteamAppId: (
      shop: GameShop,
      objectId: string,
      steamAppId: string | null
    ) => Promise<string | null>;
    updateLaunchOptions: (
      shop: GameShop,
      objectId: string,
      launchOptions: string | null
    ) => Promise<void>;
    selectGameWinePrefix: (
      shop: GameShop,
      objectId: string,
      winePrefixPath: string | null
    ) => Promise<void>;
    selectGameProtonPath: (
      shop: GameShop,
      objectId: string,
      protonPath: string | null
    ) => Promise<void>;
    getInstalledProtonVersions: () => Promise<ProtonVersion[]>;
    getGameLaunchProtonVersion: (
      shop: GameShop,
      objectId: string
    ) => Promise<string | null>;
    verifyExecutablePathInUse: (executablePath: string) => Promise<Game>;
    saveMessappKey: (
      accessToken: string,
      privateJwk: string
    ) => Promise<boolean>;
    /** The shared OS vault's DM keys (also Messapp desktop's and Purrch's). */
    loadMessappKey: (
      accessToken: string
    ) => Promise<{ private: JsonWebKey; legacy: JsonWebKey[] } | null>;
    clearMessappKey: (accessToken: string) => Promise<void>;
    chatDeleteAccount: (accessToken: string) => Promise<void>;
    chatStatus: (accessToken: string) => Promise<ChatStatus>;
    /** Returns the recovery code, shown once and never stored. */
    chatSetup: (accessToken: string, deviceName: string) => Promise<string>;
    chatRestore: (
      accessToken: string,
      code: string,
      deviceName: string
    ) => Promise<void>;
    /** Replaces the recovery backup; the old code stops working. */
    chatNewRecoveryCode: (accessToken: string) => Promise<string>;
    /** False when the user cancels the save dialog. */
    chatSaveRecoveryCode: (code: string) => Promise<boolean>;
    chatDevices: (accessToken: string) => Promise<ChatDeviceInfo[]>;
    chatRemoveDevice: (accessToken: string, deviceId: string) => Promise<void>;
    /** A retry passes the first try's `messageId`, so it can't become a second message. */
    chatSend: (
      accessToken: string,
      roomId: string,
      content: ChatContent,
      messageId?: string
    ) => Promise<{ messageId: string; keyChanged: boolean }>;
    /** The IDs of the rooms whose history changed. */
    /** Copies every old DM into this PC's local history; returns the rooms copied now. */
    chatImportAll: (accessToken: string) => Promise<number>;
    chatSync: (accessToken: string) => Promise<string[]>;
    /** Up to 100 messages before `before` (ms), oldest first. */
    chatHistory: (
      accessToken: string,
      roomId: string,
      before?: number,
      beforeId?: string
    ) => Promise<ChatMessage[]>;
    /** A synced message from this PC's store; null when it cannot be read. */
    chatPreview: (
      accessToken: string,
      roomId: string,
      messageId: string
    ) => Promise<ChatPreview | null>;
    /** A toast for a chat message; `picture` is the https address of the sender's picture. */
    showChatNotification: (
      title: string,
      body: string,
      picture?: string,
      /** A ringing call, which the in-game HUD already shows. */
      isCall?: boolean
    ) => Promise<void>;
    chatSearch: (
      accessToken: string,
      query: string,
      roomId?: string
    ) => Promise<{ room: string; message: ChatMessage }[]>;
    /** The chat's pinned messages, or those with files, newest first. */
    chatCollection: (
      accessToken: string,
      roomId: string,
      which: "pinned" | "files"
    ) => Promise<ChatMessage[]>;
    /** Tells every window that these rooms have new messages in this PC's store. */
    announceChatRooms: (rooms: string[]) => Promise<void>;
    /** Rooms a sync outside the open chat (the chats list) brought messages into. */
    onChatRoomsChanged: (cb: (rooms: string[]) => void) => () => void;
    chatPeerReady: (accessToken: string, peerId: string) => Promise<ChatPeer>;
    chatSafetyNumber: (accessToken: string, peerId: string) => Promise<string>;
    /** `number` is the one the user compared; null removes the verification. */
    chatVerify: (
      accessToken: string,
      peerId: string,
      number: string | null
    ) => Promise<void>;
    chatAcceptKey: (accessToken: string, peerId: string) => Promise<void>;
    /** Rust encrypts and uploads the file; its key never comes back here. */
    chatSendFile: (
      accessToken: string,
      roomId: string,
      file: ChatFileUpload
    ) => Promise<{ messageId: string; keyChanged: boolean }>;
    /** Returns the new group's room id. An empty name leaves it unnamed. */
    chatGroupCreate: (
      accessToken: string,
      name: string,
      members: string[]
    ) => Promise<string>;
    chatGroupSend: (
      accessToken: string,
      roomId: string,
      content: ChatContent,
      messageId?: string
    ) => Promise<{ messageId: string; keyChanged: boolean }>;
    chatGroupSendFile: (
      accessToken: string,
      roomId: string,
      file: ChatFileUpload
    ) => Promise<{ messageId: string; keyChanged: boolean }>;
    /** True when the group's history changed. */
    chatGroupSync: (accessToken: string, roomId: string) => Promise<boolean>;
    chatGroupAdd: (
      accessToken: string,
      roomId: string,
      members: string[]
    ) => Promise<void>;
    chatGroupRemove: (
      accessToken: string,
      roomId: string,
      member: string
    ) => Promise<void>;
    chatGroupLeave: (accessToken: string, roomId: string) => Promise<void>;
    /** The decrypted file `index` of a stored message, as base64. */
    chatFile: (
      accessToken: string,
      roomId: string,
      messageId: string,
      index: number
    ) => Promise<{ mime: string; data: string }>;
    /** Title, text and picture of a web page; null when it has none. */
    chatLinkPreview: (url: string) => Promise<ChatLinkPreview | null>;
    /** Asks where to save the file and writes it there. False when cancelled. */
    chatSaveFile: (
      accessToken: string,
      roomId: string,
      messageId: string,
      index: number
    ) => Promise<boolean>;
    getGraphicsOverview: (
      games: { shop: GameShop; objectId: string }[]
    ) => Promise<
      Record<
        string,
        {
          optiscaler: string | null;
          dxvk: string | null;
          upscalers: (
            | "dlss"
            | "dlssg"
            | "dlssd"
            | "fsr"
            | "fsrfg"
            | "xess"
            | "xefg"
          )[];
        }
      >
    >;
    getGameUpscalers: (
      shop: GameShop,
      objectId: string
    ) => Promise<
      {
        kind: "dlss" | "dlssg" | "dlssd" | "fsr" | "fsrfg" | "xess" | "xefg";
        file: string;
        version: string | null;
        added: boolean;
      }[]
    >;
    getDxvkStatus: (
      shop: GameShop,
      objectId: string
    ) => Promise<{
      installed: boolean;
      build: "dxvk" | "gplasync" | null;
      version: string | null;
      latestTag: string | null;
      updateAvailable: boolean;
      api: string;
      bits: 32 | 64 | null;
      anticheat: string | null;
      blockedBy: "optiscaler" | "reshade" | "anticheat" | "api" | null;
      loaded: boolean;
    }>;
    installDxvk: (
      shop: GameShop,
      objectId: string,
      build: "dxvk" | "gplasync",
      version?: string
    ) => Promise<{ version: string }>;
    getGraphicsReleases: (
      tool: "optiscaler" | "dxvk" | "gplasync"
    ) => Promise<{ tag: string; prerelease: boolean; date: string | null }[]>;
    getGraphicsCache: () => Promise<
      {
        id: string;
        tool: "optiscaler" | "fsr4" | "optipatcher" | "dxvk";
        version: string;
        size: number;
      }[]
    >;
    deleteGraphicsCache: (id: string) => Promise<void>;
    uninstallDxvk: (shop: GameShop, objectId: string) => Promise<void>;
    getGpuVendor: () => Promise<{
      vendor: "nvidia" | "amd" | "intel" | "unknown";
      name: string | null;
    }>;
    getOptiscalerGpu: () => Promise<{
      detected: "native" | "desktop" | "igpu";
      effective: "native" | "desktop" | "igpu";
      autoDlls: { exact: string | null; lossy: string | null };
    }>;
    getOptiscalerStatus: (
      shop: GameShop,
      objectId: string,
      proxy?: string
    ) => Promise<{
      installed: boolean;
      version: string | null;
      proxy: string | null;
      loaded: "live" | "loaded" | null;
      api: string;
      anticheat: string | null;
      proxies: string[];
      latestTag: string | null;
      updateAvailable: boolean;
      fsr4Available: boolean;
      fsr4Gpu: "native" | "desktop" | "igpu";
      fsr4Variant: "exact" | "lossy";
      proxyConflict: string | null;
      dxvkInstalled: boolean;
      optipatcher: boolean;
      reshade: string | null;
      leftovers: boolean;
    }>;
    installOptiscaler: (
      shop: GameShop,
      objectId: string,
      proxy: string,
      version?: string
    ) => Promise<{ version: string }>;
    uninstallOptiscaler: (shop: GameShop, objectId: string) => Promise<void>;
    getModSupport: (
      shop: GameShop,
      objectId: string
    ) => Promise<ModSupport | null>;
    getModdableGames: (
      games: { shop: GameShop; objectId: string; title: string }[]
    ) => Promise<
      {
        shop: GameShop;
        objectId: string;
        source: "thunderstore" | "nexus";
        community?: string;
        name?: string;
        nexus?: {
          gameId: number;
          domainName: string;
          name: string;
          modCount: number;
        };
      }[]
    >;
    getModOverview: (shop: GameShop, objectId: string) => Promise<ModOverview>;
    searchMods: (
      shop: GameShop,
      objectId: string,
      options: ModSearchOptions
    ) => Promise<ModSearchResponse>;
    getModDetails: (
      shop: GameShop,
      objectId: string,
      id: string
    ) => Promise<ModDetails>;
    installMod: (
      shop: GameShop,
      objectId: string,
      id: string
    ) => Promise<ModOverview>;
    removeMod: (
      shop: GameShop,
      objectId: string,
      id: string
    ) => Promise<ModOverview>;
    setModEnabled: (
      shop: GameShop,
      objectId: string,
      id: string,
      enabled: boolean
    ) => Promise<ModOverview>;
    moveMod: (
      shop: GameShop,
      objectId: string,
      id: string,
      index: number
    ) => Promise<ModOverview>;
    updateMods: (
      shop: GameShop,
      objectId: string,
      ids: string[]
    ) => Promise<ModOverview>;
    switchModProfile: (
      shop: GameShop,
      objectId: string,
      name: string
    ) => Promise<ModOverview>;
    activateMods: (shop: GameShop, objectId: string) => Promise<ModOverview>;
    disableMods: (shop: GameShop, objectId: string) => Promise<ModOverview>;
    importGaleMods: (shop: GameShop, objectId: string) => Promise<ModOverview>;
    importNexusAppMods: (
      shop: GameShop,
      objectId: string
    ) => Promise<ModOverview>;
    installSmapi: (shop: GameShop, objectId: string) => Promise<ModOverview>;
    getModHealth: (
      shop: GameShop,
      objectId: string
    ) => Promise<ModHealthIssue[]>;
    getNexusAccount: () => Promise<NexusAccount | null>;
    setNexusApiKey: (key: string) => Promise<NexusAccount>;
    clearNexusApiKey: () => Promise<void>;
    getNxmHandler: () => Promise<boolean>;
    setNxmHandler: () => Promise<boolean>;
    getPendingFomods: () => Promise<FomodRequest[]>;
    answerFomod: (id: string, choice: FomodChoice | null) => Promise<void>;
    onNexusFomod: (cb: (request: FomodRequest) => void) => () => void;
    openNexusPage: (url: string) => Promise<void>;
    onModsChanged: (
      cb: (value: { shop: GameShop; objectId: string }) => void
    ) => () => Electron.IpcRenderer;
    onNexusDownload: (
      cb: (value: {
        name: string;
        stage:
          | "download"
          | "extract"
          | "choose"
          | "apply"
          | "redmod"
          | "idle"
          | "done"
          | "error";
        progress: number;
        message: string | null;
      }) => void
    ) => () => Electron.IpcRenderer;
    getOptiscalerProfiles: () => Promise<
      {
        id: string;
        name: string | null;
        builtin: boolean;
        values: Record<string, string>;
      }[]
    >;
    saveOptiscalerProfile: (
      id: string | null,
      name: string,
      values: Record<string, string>
    ) => Promise<unknown>;
    deleteOptiscalerProfile: (id: string) => Promise<void>;
    applyOptiscalerProfile: (
      shop: GameShop,
      objectId: string,
      id: string
    ) => Promise<{ skipped: string[] }>;
    cleanupOptiscaler: (
      shop: GameShop,
      objectId: string,
      apply: boolean
    ) => Promise<{ files: string[] }>;
    setOptiPatcher: (
      shop: GameShop,
      objectId: string,
      enabled: boolean
    ) => Promise<void>;
    getOptiscalerConfig: (
      shop: GameShop,
      objectId: string
    ) => Promise<
      ({ group: string; key: string; value: string } & (
        | { type: "select"; options: string[] }
        | { type: "number"; min: number; max: number; step: number }
      ))[]
    >;
    setOptiscalerConfig: (
      shop: GameShop,
      objectId: string,
      key: string,
      value: string
    ) => Promise<void>;
    getLibrary: (includeConcealed?: boolean) => Promise<LibraryGame[]>;
    getHiddenLibrary: () => Promise<LibraryGame[]>;
    setGameVisibility: (
      shop: GameShop,
      objectId: string,
      field: "isHiddenFromOthers" | "isConcealed",
      value: boolean
    ) => Promise<{ isHiddenFromOthers: boolean; isConcealed: boolean }>;
    refreshLibraryAssets: () => Promise<void>;
    getRemoteLibrarySyncState: () => Promise<boolean>;
    openGameInstaller: (shop: GameShop, objectId: string) => Promise<boolean>;
    hasGameInstaller: (shop: GameShop, objectId: string) => Promise<boolean>;
    hasDownloadFolder: (shop: GameShop, objectId: string) => Promise<boolean>;
    getExecutablePickerPath: (
      shop: GameShop,
      objectId: string
    ) => Promise<string | null>;
    openGameInstallerPath: (shop: GameShop, objectId: string) => Promise<void>;
    openGameWinetricks: (shop: GameShop, objectId: string) => Promise<boolean>;
    openGameExecutablePath: (shop: GameShop, objectId: string) => Promise<void>;
    getGameSaveFolder: (
      shop: GameShop,
      objectId: string
    ) => Promise<string | null>;
    openGameSaveFolder: (
      shop: GameShop,
      objectId: string,
      saveFolderPath: string
    ) => Promise<boolean>;
    openGame: (
      shop: GameShop,
      objectId: string,
      executablePath: string,
      launchOptions?: string | null
    ) => Promise<void>;
    openClassicsGame: (
      shop: GameShop,
      objectId: string,
      discPath?: string,
      force?: boolean
    ) => Promise<void>;
    updateClassicsDisc: (
      shop: GameShop,
      objectId: string,
      patch: {
        selectedDiscPath?: string | null;
        dontAskDiscSelection?: boolean;
        platform?: string | null;
        addDisc?: { path: string; label: string; fileName: string };
        removeDiscPath?: string;
      }
    ) => Promise<LibraryGame>;
    getEmulatorRomExtensions: (system: EmulatorSystem) => Promise<string[]>;
    closeGame: (shop: GameShop, objectId: string) => Promise<boolean>;
    removeGameFromLibrary: (shop: GameShop, objectId: string) => Promise<void>;
    removeGame: (shop: GameShop, objectId: string) => Promise<void>;
    deleteGameFolder: (
      shop: GameShop,
      objectId: string,
      options?: { deleteSourceArchive?: boolean }
    ) => Promise<unknown>;
    hasSourceArchive: (shop: GameShop, objectId: string) => Promise<boolean>;
    recheckInstalledExecutable: (
      shop: GameShop,
      objectId: string
    ) => Promise<boolean>;
    getGameByObjectId: (
      shop: GameShop,
      objectId: string
    ) => Promise<LibraryGame | null>;
    getGamesRunning: () => Promise<
      Pick<GameRunning, "id" | "sessionDurationInMillis">[]
    >;
    onGamesRunning: (
      cb: (
        gamesRunning: Pick<GameRunning, "id" | "sessionDurationInMillis">[]
      ) => void
    ) => () => Electron.IpcRenderer;
    onLibraryBatchComplete: (cb: () => void) => () => Electron.IpcRenderer;
    onRemoteLibrarySyncStateChange: (
      cb: (syncing: boolean) => void
    ) => () => Electron.IpcRenderer;
    onDownloadsUpdated: (cb: () => void) => () => Electron.IpcRenderer;
    onClassicsImportStatus: (
      cb: (importing: boolean) => void
    ) => () => Electron.IpcRenderer;
    getClassicsImportStatus: () => Promise<boolean>;
    getActiveClassicsImport: () => Promise<{
      requestId: string;
      system: EmulatorSystem;
      phase: "scanning" | "matching" | "done";
      processed: number;
      total: number;
      percent: number;
      currentFile: string | null;
      status: "matched" | "wrong_platform" | "unmatched" | null;
      discovered: number;
      matched: number;
      sizeBytes: number;
    } | null>;
    onClassicsImportProgress: (
      cb: (
        payload:
          | {
              type: "progress";
              requestId: string;
              system: EmulatorSystem;
              phase: "scanning" | "matching";
              processed: number;
              total: number;
              percent: number;
              currentFile: string | null;
              status: "matched" | "wrong_platform" | "unmatched" | null;
              discovered: number;
              matched: number;
              sizeBytes: number;
            }
          | {
              type: "done" | "cancelled";
              requestId: string;
              system: EmulatorSystem;
              fileCount: number;
              sizeBytes: number;
              matched: number;
              unmatched: number;
              unmatchedFiles: {
                name: string;
                reason: "wrong_platform" | "unmatched";
              }[];
            }
          | {
              type: "error";
              requestId: string;
              system: EmulatorSystem;
              message: string;
            }
      ) => void
    ) => () => Electron.IpcRenderer;
    resetGameAchievements: (shop: GameShop, objectId: string) => Promise<void>;
    changeGamePlayTime: (
      shop: GameShop,
      objectId: string,
      playtimeInSeconds: number
    ) => Promise<void>;
    resetGamePlayTime: (shop: GameShop, objectId: string) => Promise<void>;
    /* User preferences */
    authenticateRealDebrid: (apiToken: string) => Promise<RealDebridUser>;
    authenticatePremiumize: (apiToken: string) => Promise<PremiumizeUser>;
    authenticateAllDebrid: (apiToken: string) => Promise<AllDebridUser>;
    authenticateTorBox: (apiToken: string) => Promise<TorBoxUser>;
    updateRichPresence: (
      activity: RichPresenceActivity | null
    ) => Promise<void>;
    getUserPreferences: () => Promise<UserPreferences | null>;
    updateUserPreferences: (
      preferences: Partial<UserPreferences>
    ) => Promise<void>;
    /* Emulators */
    getEmulatorConfigs: () => Promise<EmulatorConfigMap>;
    getRpcs3ConfigRootStatus: () => Promise<
      import("@types").Rpcs3ConfigRootStatus
    >;
    setRpcs3ConfigRoot: (root: string) => Promise<EmulatorConfig>;
    detectEmulators: () => Promise<EmulatorConfigMap>;
    detectEmulator: (system: EmulatorSystem) => Promise<EmulatorConfig>;
    previewEmulatorExecutable: (
      system: EmulatorSystem,
      executablePath?: string | null
    ) => Promise<{
      executablePath: string;
      detectedVersion: string | null;
    } | null>;
    setEmulatorExecutablePath: (
      system: EmulatorSystem,
      executablePath: string | null
    ) => Promise<EmulatorConfig | null>;
    setEmulatorBiosPath: (
      system: EmulatorSystem,
      biosPath: string | null
    ) => Promise<EmulatorConfig>;
    addRomFolder: (
      system: EmulatorSystem,
      folderPath: string,
      scanSubfolders: boolean,
      language?: string
    ) => Promise<EmulatorConfig>;
    registerRomFolder: (
      system: EmulatorSystem,
      folderPath: string,
      scanSubfolders: boolean
    ) => Promise<EmulatorConfig>;
    removeRomFolder: (
      system: EmulatorSystem,
      folderId: string
    ) => Promise<EmulatorConfig>;
    listEmulatorRoms: (system: EmulatorSystem) => Promise<DetectedRom[]>;
    toggleRomFolderSubfolders: (
      system: EmulatorSystem,
      folderId: string,
      scanSubfolders: boolean
    ) => Promise<EmulatorConfig>;
    rescanEmulator: (
      system: EmulatorSystem,
      language?: string
    ) => Promise<EmulatorConfig>;
    checkPs3Firmware: (
      executablePath: string | null
    ) => Promise<{ installed: boolean }>;
    checkEmulatorBios: (
      system: EmulatorSystem,
      executablePath: string | null,
      manualBiosPath?: string | null
    ) => Promise<{ installed: boolean; detectedPath: string | null }>;
    getEmulatorInstallOptions: (
      binary: EmulatorBinary
    ) => Promise<ResolvedInstallOption[]>;
    installEmulator: (
      binary: EmulatorBinary,
      optionId: string
    ) => Promise<EmulatorInstallResult>;
    onEmulatorInstallProgress: (
      cb: (payload: EmulatorInstallProgress) => void
    ) => () => void;
    /* RetroArch */
    getRetroArchConfig: () => Promise<RetroArchConfig>;
    detectRetroArch: () => Promise<RetroArchConfig>;
    previewRetroArchExecutable: (
      executablePath?: string | null
    ) => Promise<RetroArchExecutablePreview | null>;
    setRetroArchExecutablePath: (
      executablePath: string | null
    ) => Promise<RetroArchConfig | null>;
    setRetroArchCoresDir: (coresDir: string | null) => Promise<RetroArchConfig>;
    getRetroArchInstallOptions: () => Promise<RetroArchInstallOption[]>;
    installRetroArch: (optionId: string) => Promise<RetroArchInstallResult>;
    installRetroArchCore: (
      core: RetroArchCoreName
    ) => Promise<RetroArchCoreInstallResult>;
    installAllRetroArchCores: () => Promise<RetroArchCoreInstallResult[]>;
    onRetroArchCoreInstallProgress: (
      cb: (payload: RetroArchCoreInstallProgress) => void
    ) => () => void;
    onRetroArchInstallProgress: (
      cb: (payload: RetroArchInstallProgress) => void
    ) => () => void;
    importRetroArchRoms: (
      folders: { path: string; scanSubfolders: boolean }[],
      language: string
    ) => Promise<{ requestId: string }>;
    cancelRetroArchImport: (requestId: string) => Promise<void>;
    rescanRetroArch: (language?: string) => Promise<RetroArchConfig>;
    listRetroArchRoms: () => Promise<
      (DetectedRom & { platform: RetroArchPlatform })[]
    >;
    getActiveRetroArchImport: () => Promise<{
      requestId: string;
      phase: "scanning" | "matching" | "done";
      processed: number;
      total: number;
      percent: number;
      currentFile: string | null;
      status: "matched" | "unmatched" | null;
      discovered: number;
      matched: number;
      sizeBytes: number;
    } | null>;
    onRetroArchImportProgress: (
      cb: (
        payload:
          | {
              type: "progress";
              requestId: string;
              phase: "scanning" | "matching";
              processed: number;
              total: number;
              percent: number;
              currentFile: string | null;
              status: "matched" | "unmatched" | null;
              discovered: number;
              matched: number;
              sizeBytes: number;
            }
          | {
              type: "done" | "cancelled";
              requestId: string;
              fileCount: number;
              sizeBytes: number;
              matched: number;
              unmatched: number;
              unmatchedFiles: { name: string; reason: "unmatched" }[];
            }
          | {
              type: "error";
              requestId: string;
              message: string;
            }
      ) => void
    ) => () => void;
    onRetroArchImportStatus: (cb: (importing: boolean) => void) => () => void;
    previewRetroArchRomFolder: (
      folderPath: string,
      scanSubfolders: boolean
    ) => Promise<{ fileCount: number }>;
    checkRetroArchExecutable: () => Promise<{ exists: boolean }>;
    removeRetroArch: () => Promise<RetroArchConfig>;
    addRetroArchRomFolder: (
      folderPath: string,
      scanSubfolders: boolean
    ) => Promise<RetroArchConfig>;
    changeRetroArchRomFolder: (
      folderId: string,
      newPath: string
    ) => Promise<RetroArchConfig>;
    removeRetroArchRomFolder: (folderId: string) => Promise<RetroArchConfig>;
    toggleRetroArchSubfolders: (
      folderId: string,
      scanSubfolders: boolean
    ) => Promise<RetroArchConfig>;
    previewRomFolder: (
      system: EmulatorSystem,
      folderPath: string,
      scanSubfolders: boolean
    ) => Promise<{ fileCount: number; sizeBytes: number }>;
    getEmulatorRomPaths: (system: EmulatorSystem) => Promise<string[]>;
    addEmulatorRomPath: (
      system: EmulatorSystem,
      folderPath: string
    ) => Promise<boolean>;
    getRpcs3DefaultSources: () => Promise<{
      gamesDir: string | null;
      gamesYmlPath: string | null;
      gamesYmlEntries: { titleId: string; path: string }[];
    }>;
    removeEmulator: (system: EmulatorSystem) => Promise<EmulatorConfig>;
    checkEmulatorExecutable: (
      system: EmulatorSystem
    ) => Promise<{ exists: boolean }>;
    importLaunchboxRoms: (
      system: EmulatorSystem,
      folders: { path: string; scanSubfolders: boolean }[],
      language: string
    ) => Promise<{ requestId: string }>;
    cancelLaunchboxImport: (requestId: string) => Promise<void>;
    scanPs2Memcards: (
      input: Ps2MemcardScanInput
    ) => Promise<{ requestId: string }>;
    cancelPs2MemcardScan: (requestId: string) => Promise<void>;
    onPs2MemcardScanProgress: (
      requestId: string,
      cb: (payload: Ps2MemcardScanProgress) => void
    ) => () => Electron.IpcRenderer;
    listPs2MemcardSaves: () => Promise<Ps2MemoryCardSaveRecord[]>;
    forgetPs2MemcardSave: (
      cardFilePath: string,
      folderName: string
    ) => Promise<void>;
    forgetPs2MemcardCard: (cardFilePath: string) => Promise<void>;
    exportPs2Save: (
      cardFilePath: string,
      folderName: string,
      suggestedName: string
    ) => Promise<Ps2ExportResult>;
    scanPs1Memcards: (
      input: Ps2MemcardScanInput
    ) => Promise<{ requestId: string }>;
    cancelPs1MemcardScan: (requestId: string) => Promise<void>;
    onPs1MemcardScanProgress: (
      requestId: string,
      cb: (payload: Ps2MemcardScanProgress) => void
    ) => () => Electron.IpcRenderer;
    listPs1MemcardSaves: () => Promise<Ps2MemoryCardSaveRecord[]>;
    forgetPs1MemcardSave: (
      cardFilePath: string,
      identifier: string
    ) => Promise<void>;
    forgetPs1MemcardCard: (cardFilePath: string) => Promise<void>;
    exportPs1Save: (
      cardFilePath: string,
      identifier: string,
      suggestedName: string
    ) => Promise<Ps2ExportResult>;
    listLocalEmulationSaves: (
      platform: EmulationSavePlatform
    ) => Promise<Ps2MemoryCardSaveRecord[]>;
    listEmulationBackups: (
      platform: EmulationSavePlatform
    ) => Promise<EmulationBackup[]>;
    createEmulationBackup: (
      platform: EmulationSavePlatform,
      source: string,
      title: string
    ) => Promise<EmulationBackup>;
    renameEmulationBackup: (
      platform: EmulationSavePlatform,
      file: string,
      label: string
    ) => Promise<void>;
    deleteEmulationBackup: (
      platform: EmulationSavePlatform,
      file: string
    ) => Promise<void>;
    /** Resolves with the restored path. */
    restoreEmulationBackup: (
      platform: EmulationSavePlatform,
      file: string
    ) => Promise<string>;
    inspectMemcard: (
      platform: EmulationSavePlatform,
      cardFilePath: string
    ) => Promise<MemcardFormatState>;
    onUserPreferencesUpdated: (
      cb: (preferences: UserPreferences | null) => void
    ) => () => Electron.IpcRenderer;
    autoLaunch: (autoLaunchProps: {
      enabled: boolean;
      minimized: boolean;
    }) => Promise<void>;
    extractGameDownload: (shop: GameShop, objectId: string) => Promise<boolean>;
    scanInstalledGames: (
      additionalDirectories?: string[],
      includeDefaultDirectories?: boolean,
      addGamesToLibrary?: boolean,
      requestId?: string
    ) => Promise<{
      linkedGames: {
        title: string;
        executablePath: string;
        iconUrl: string | null;
      }[];
      addedGames: {
        title: string;
        executablePath: string;
        iconUrl: string | null;
      }[];
      ambiguousMatches: {
        executablePath: string;
        choices: { objectId: string; title: string; iconUrl: string | null }[];
      }[];
      total: number;
    }>;
    cancelScanInstalledGames: (requestId: string) => Promise<void>;
    addScannedGames: (
      picks: { objectId: string; executablePath: string }[]
    ) => Promise<
      {
        title: string;
        executablePath: string;
        iconUrl: string | null;
      }[]
    >;
    onGameInstallerClosed: (
      cb: (shop: GameShop, objectId: string, executableFound: boolean) => void
    ) => () => Electron.IpcRenderer;
    onExtractionComplete: (
      cb: (shop: GameShop, objectId: string) => void
    ) => () => Electron.IpcRenderer;
    onExtractionProgress: (
      cb: (shop: GameShop, objectId: string, progress: number) => void
    ) => () => Electron.IpcRenderer;
    onExtractionFailed: (
      cb: (
        shop: GameShop,
        objectId: string,
        failure: ExtractionFailure | null
      ) => void
    ) => () => Electron.IpcRenderer;
    onDownloadHalted: (
      cb: (gameTitle: string) => void
    ) => () => Electron.IpcRenderer;
    onGameExecutableNotFound: (
      cb: (shop: GameShop, objectId: string) => void
    ) => () => Electron.IpcRenderer;
    getBundledGameSetup: (objectId: string) => Promise<BundledGameSetup>;
    openBundledGameLauncher: (objectId: string) => Promise<void>;
    downloadBundledGame: (objectId: string) => Promise<void>;
    onBundledGameProgress: (
      cb: (progress: {
        id: string;
        phase: "downloading" | "extracting";
        percent: number;
      }) => void
    ) => () => Electron.IpcRenderer;
    openHydraBackupsFolder: () => Promise<void>;
    importHydraBackup: () => Promise<{
      games: number;
      unlocks: number;
      saveBackups: number;
    } | null>;
    getPlaytimeSummary: () => Promise<{
      totalPlayTimeInMilliseconds: number;
      gameCount: number;
      playedGameCount: number;
      mostPlayed: {
        shop: GameShop;
        objectId: string;
        title: string | null;
        playTimeInMilliseconds: number;
      }[];
    }>;
    getAllPlaySessions: () => Promise<PlaySession[]>;
    getPlaySessions: (
      shop: GameShop,
      objectId: string
    ) => Promise<Omit<PlaySession, "title">[]>;
    listLocalSaveBackups: (
      shop: GameShop,
      objectId: string
    ) => Promise<LocalSaveBackup[]>;
    createLocalSaveBackup: (
      shop: GameShop,
      objectId: string,
      label?: string
    ) => Promise<LocalSaveBackup>;
    restoreLocalSaveBackup: (
      shop: GameShop,
      objectId: string,
      file: string
    ) => Promise<void>;
    deleteLocalSaveBackup: (
      shop: GameShop,
      objectId: string,
      file: string
    ) => Promise<void>;
    openLocalSaveBackupsFolder: (
      shop: GameShop,
      objectId: string
    ) => Promise<void>;
    getSaveBackupsDir: () => Promise<string>;
    selectSaveBackupsDir: () => Promise<string | null>;
    connectGoogleDrive: () => Promise<GoogleDriveStatus>;
    disconnectGoogleDrive: () => Promise<void>;
    getGoogleDriveStatus: () => Promise<GoogleDriveStatus>;
    listDriveSaveBackups: (
      shop: GameShop,
      objectId: string
    ) => Promise<DriveSaveBackup[]>;
    uploadSaveBackupToDrive: (
      shop: GameShop,
      objectId: string,
      file: string
    ) => Promise<void>;
    downloadDriveSaveBackup: (
      shop: GameShop,
      objectId: string,
      driveFileId: string
    ) => Promise<void>;
    deleteDriveSaveBackup: (driveFileId: string) => Promise<void>;
    setAutomaticCloudSync: (
      shop: GameShop,
      objectId: string,
      enabled: boolean
    ) => Promise<void>;
    onBundledGameSetupRequired: (
      cb: (objectId: string) => void
    ) => () => Electron.IpcRenderer;
    onBundledGameLaunchError: (
      cb: (objectId: string, problems: string[]) => void
    ) => () => Electron.IpcRenderer;
    onArchiveDeletionPrompt: (
      cb: (archivePaths: string[]) => void
    ) => () => Electron.IpcRenderer;
    deleteArchive: (filePath: string) => Promise<boolean>;
    getDefaultWinePrefixSelectionPath: () => Promise<string | null>;
    createSteamShortcut: (
      shop: GameShop,
      objectId: string,
      options?: CreateSteamShortcutOptions
    ) => Promise<void>;
    deleteSteamShortcut: (shop: GameShop, objectId: string) => Promise<void>;
    checkSteamShortcut: (shop: GameShop, objectId: string) => Promise<boolean>;

    /* Download sources */
    addDownloadSource: (url: string) => Promise<DownloadSource>;
    removeDownloadSource: (
      removeAll = false,
      downloadSourceId?: string
    ) => Promise<void>;
    getDownloadSources: () => Promise<DownloadSource[]>;
    syncDownloadSources: () => Promise<void>;
    getDownloadSourcesCheckBaseline: () => Promise<string | null>;
    getDownloadSourcesSinceValue: () => Promise<string | null>;

    /* Hardware */
    getDiskFreeSpace: (path: string) => Promise<DiskUsage | null>;
    checkFolderWritePermission: (path: string) => Promise<boolean>;
    getNetworkInterfaces: () => Promise<NetworkInterface[]>;

    /* Cloud save */

    /* Clipboard */
    clipboard: {
      writeText: (text: string) => Promise<void>;
    };

    /* Misc */
    openExternal: (src: string) => Promise<void>;
    getVersion: () => Promise<string>;
    getNoctaliaTheme: () => Promise<string | null>;
    getAppSessionId: () => Promise<string>;
    isStaging: () => Promise<boolean>;
    ping: () => string;
    getDefaultDownloadsPath: () => Promise<string>;
    getLocalScreenshots: () => Promise<LibraryScreenshot[]>;
    getLocalScreenshotsForGame: (
      shop: GameShop,
      objectId: string
    ) => Promise<LocalScreenshot[]>;
    deleteLocalScreenshotForGame: (
      shop: GameShop,
      objectId: string,
      path: string
    ) => Promise<void>;
    getScreenshotCommand: () => Promise<string>;
    /** The compositor config action that opens the in-game overlay. */
    getOverlayCommand: () => Promise<string>;
    /** Shows the overlay's window; its page calls this once it can be closed. */
    overlayReady: () => Promise<void>;
    closeOverlay: () => Promise<void>;
    /** The overlay's web browser, see src-tauri/src/overlay_browser.rs. */
    overlayBrowser: (command: OverlayBrowserCommand) => Promise<void>;
    onOverlayBrowser: (
      cb: (page: { url: string; loading: boolean; blocking: boolean }) => void
    ) => () => void;
    /** Tells the overlay's windows about the call in this one. */
    publishCall: (view: CallView | null) => Promise<void>;
    /** Linux: a way out for one call connection, see src-tauri/src/call_path.rs. */
    openCallPath: (relay: CallRelay | null) => Promise<OpenedCallPath | null>;
    /** For each peer, the port that stands for it straight and through the relay. */
    joinCallPath: (
      id: number,
      ends: CallPathEnds
    ) => Promise<[number | null, number | null][]>;
    closeCallPath: (id: number) => Promise<void>;
    /** Linux: shares the picked screen as a camera of this name, see src-tauri/src/linux_share.rs. */
    startScreenShare: () => Promise<string | null>;
    stopScreenShare: (name: string) => Promise<void>;
    onScreenShareEnded: (cb: () => void) => () => void;
    /** Base64 of 16-bit stereo samples at 48 kHz. */
    onScreenSound: (cb: (samples: string) => void) => () => void;
    getHud: () => Promise<HudView>;
    /** Shows a window that lies over the game. */
    hudReady: (label: "hud" | "pinned-screen") => Promise<void>;
    /** Keeps a friend's screen over the game after the overlay closes; null stops that. */
    pinScreen: (pin: ScreenPin | null) => Promise<void>;
    /** From the main window, for the connection that carries a friend's screen to another one. */
    sendScreenSignal: (
      label: ScreenWindow,
      signal: LinkSignal
    ) => Promise<void>;
    onScreenSignal: (cb: (signal: LinkSignal) => void) => () => void;
    onHudChanged: (cb: (view: HudView) => void) => () => void;
    /** A call button of the overlay, for the main window. */
    sendCallCommand: (command: CallCommand) => Promise<void>;
    onCallCommand: (cb: (command: CallCommand) => void) => () => void;
    getScreenshotsPath: () => Promise<string>;
    getAchievementSouvenirSyncStatus: () => Promise<AchievementSouvenirSyncStatus>;
    getAchievementSouvenirSyncDetails: () => Promise<AchievementSouvenirSyncDetails>;
    retryAchievementSouvenirSync: () => Promise<AchievementSouvenirSyncRetryResult>;
    cleanupAchievementSouvenirSync: () => Promise<AchievementSouvenirSyncCleanupResult>;
    onAchievementSouvenirSyncStatus: (
      cb: (status: AchievementSouvenirSyncStatus) => void
    ) => () => Electron.IpcRenderer;
    onAchievementSouvenirSyncCompleted: (
      cb: (syncedCount: number) => void
    ) => () => Electron.IpcRenderer;
    onAchievementSouvenirScreenshotsMissing: (
      cb: (count: number) => void
    ) => () => Electron.IpcRenderer;
    openFolder: (folderPath: string) => Promise<string>;
    isPortableVersion: boolean;
    showOpenDialog: (
      options: Electron.OpenDialogOptions
    ) => Promise<Electron.OpenDialogReturnValue>;
    readDirectory: (path: string) => Promise<FileExplorerEntry[]>;
    getPathInfo: (path: string) => Promise<FileExplorerPathInfo>;
    listDrives: () => Promise<string[]>;
    showItemInFolder: (path: string) => Promise<void>;
    getImageDataUrl: (imageUrl: string) => Promise<string | null>;
    getProcessedImage: (
      imageUrl: string | null,
      options: { width: number; height: number; preserveAnimation?: boolean }
    ) => Promise<string | null>;
    hydraApi: {
      get: <T = unknown>(
        url: string,
        options?: {
          params?: unknown;
          needsAuth?: boolean;
          needsSubscription?: boolean;
          ifModifiedSince?: Date;
        }
      ) => Promise<T>;
      post: <T = unknown>(
        url: string,
        options?: {
          data?: unknown;
          needsAuth?: boolean;
          needsSubscription?: boolean;
        }
      ) => Promise<T>;
      postResponse: <T = unknown>(
        url: string,
        options?: {
          data?: unknown;
          needsAuth?: boolean;
          needsSubscription?: boolean;
          acceptedStatuses?: number[];
        }
      ) => Promise<{ status: number; data: T }>;
      put: <T = unknown>(
        url: string,
        options?: {
          data?: unknown;
          needsAuth?: boolean;
          needsSubscription?: boolean;
        }
      ) => Promise<T>;
      patch: <T = unknown>(
        url: string,
        options?: {
          data?: unknown;
          needsAuth?: boolean;
          needsSubscription?: boolean;
        }
      ) => Promise<T>;
      delete: <T = unknown>(
        url: string,
        options?: {
          needsAuth?: boolean;
          needsSubscription?: boolean;
        }
      ) => Promise<T>;
    };
    canInstallCommonRedist: () => Promise<boolean>;
    installCommonRedist: () => Promise<void>;
    installHydraDeckyPlugin: () => Promise<{
      success: boolean;
      path: string;
      currentVersion: string | null;
      expectedVersion: string;
      error?: string;
    }>;
    getHydraDeckyPluginInfo: () => Promise<{
      installed: boolean;
      version: string | null;
      path: string;
      outdated: boolean;
      expectedVersion: string | null;
    }>;
    checkHomebrewFolderExists: () => Promise<boolean>;
    onCommonRedistProgress: (
      cb: (value: { log: string; complete: boolean }) => void
    ) => () => Electron.IpcRenderer;
    onPreflightProgress: (
      cb: (value: { status: string; detail: string | null }) => void
    ) => () => Electron.IpcRenderer;
    onGameLauncherStatus: (
      cb: (value: GameLauncherStatusPayload) => void
    ) => () => Electron.IpcRenderer;
    getGameLauncherStatuses: (
      shop: GameShop,
      objectId: string
    ) => Promise<GameLauncherStatusPayload[]>;
    resetCommonRedistPreflight: () => Promise<void>;
    saveTempFile: (fileName: string, fileData: Uint8Array) => Promise<string>;
    deleteTempFile: (filePath: string) => Promise<void>;
    platform: NodeJS.Platform;
    isWayland: boolean;

    /* Auto update */
    onAutoUpdaterEvent: (
      cb: (event: AppUpdaterEvent) => void
    ) => () => Electron.IpcRenderer;
    checkForUpdates: () => Promise<boolean>;
    restartAndInstallUpdate: () => Promise<void>;

    /* Auth */
    onSteamConnected: (cb: () => void) => () => Electron.IpcRenderer;
    onSteamConnectError: (
      cb: (code: SteamConnectErrorCode) => void
    ) => () => Electron.IpcRenderer;
    /* GOG */
    startGogOAuth: () => Promise<void>;
    getGogIntegrationStatus: () => Promise<GogIntegrationStatus>;
    disconnectGog: (deleteImportedData: boolean) => Promise<void>;
    startGogSync: () => Promise<GogSyncState>;
    cancelGogSync: () => Promise<void>;
    getGogSyncState: () => Promise<GogSyncState>;
    onGogSyncProgress: (
      cb: (state: GogSyncState) => void
    ) => () => Electron.IpcRenderer;
    onGogSyncFinished: (
      cb: (payload: GogSyncFinishedPayload) => void
    ) => () => Electron.IpcRenderer;
    onGogConnected: (cb: () => void) => () => Electron.IpcRenderer;
    onGogConnectError: (cb: () => void) => () => Electron.IpcRenderer;
    /* Epic */
    startEpicAuth: () => Promise<void>;
    getEpicConnection: () => Promise<EpicIntegrationStatus>;
    disconnectEpic: (deleteImportedData: boolean) => Promise<void>;
    startEpicSync: () => Promise<EpicSyncState>;
    cancelEpicSync: () => Promise<void>;
    getEpicSyncState: () => Promise<EpicSyncState>;
    onEpicSyncProgress: (
      cb: (state: EpicSyncState) => void
    ) => () => Electron.IpcRenderer;
    onEpicSyncFinished: (
      cb: (payload: EpicSyncFinishedPayload) => void
    ) => () => Electron.IpcRenderer;
    onEpicConnected: (cb: () => void) => () => Electron.IpcRenderer;
    onEpicConnectError: (cb: () => void) => () => Electron.IpcRenderer;
    /* User */
    getComparedUnlockedAchievements: (
      objectId: string,
      shop: GameShop,
      userId: string
    ) => Promise<ComparedAchievements>;
    getUnlockedAchievements: (
      objectId: string,
      shop: GameShop
    ) => Promise<UserAchievement[]>;
    deleteAchievementSouvenir: (payload: {
      souvenirId: string;
    }) => Promise<void>;
    getRetroAchievementsAchievements: (
      objectId: string,
      shop: GameShop,
      raGameId?: number
    ) => Promise<UserAchievement[] | null>;
    resetRetroAchievementsAchievements: (
      pendingSouvenirsOnly?: boolean
    ) => Promise<void>;
    openRetroAchievementsConnectionWindow: () => Promise<void>;
    minimizeRetroAchievementsConnectionWindow: () => Promise<void>;
    closeRetroAchievementsConnectionWindow: () => Promise<void>;
    completeRetroAchievementsConnectionWindow: () => Promise<void>;
    onRetroAchievementsConnected: (
      cb: () => void
    ) => () => Electron.IpcRenderer;
    startSteamOAuth: () => Promise<void>;
    getSteamIntegrationStatus: () => Promise<SteamIntegrationStatus>;
    disconnectSteam: (deleteImportedData: boolean) => Promise<void>;
    startSteamSync: () => Promise<SteamSyncState>;
    cancelSteamSync: () => Promise<void>;
    getSteamSyncState: () => Promise<SteamSyncState>;
    syncSteamGameOnGamePage: (steamAppId: string) => Promise<boolean>;
    onSteamSyncProgress: (
      cb: (state: SteamSyncState) => void
    ) => () => Electron.IpcRenderer;
    onSteamSyncFinished: (
      cb: (payload: SteamSyncFinishedPayload) => void
    ) => () => Electron.IpcRenderer;

    /* Profile */
    getMe: () => Promise<UserDetails | null>;
    updateProfile: (
      updateProfile: UpdateProfileRequest
    ) => Promise<UserProfile>;
    updateProfile: (updateProfile: UpdateProfileProps) => Promise<UserProfile>;
    getProfileImageMetadata: (
      path: string
    ) => Promise<{ mimeType: string | null; isAnimated: boolean }>;
    processProfileImage: (
      path: string
    ) => Promise<{ imagePath: string; mimeType: string }>;
    cropProfileImage: (
      path: string,
      params: {
        left: number;
        top: number;
        width: number;
        height: number;
        outputWidth: number;
        outputHeight: number;
        rotation?: number;
      }
    ) => Promise<{ imagePath: string }>;
    onSyncNotificationCount: (
      cb: (notification: NotificationSync) => void
    ) => () => Electron.IpcRenderer;

    /* Store prices and wishlist */
    getGamePrices: (
      objectIds: string[]
    ) => Promise<Record<string, GamePriceEntry>>;
    getFeaturedCategories: () => Promise<FeaturedCategories>;
    searchSteamCatalogue: (
      payload: CatalogueSearchPayload & { take: number; skip: number }
    ) => Promise<{
      edges: CatalogueSearchResult[];
      count: number;
      /** Set when the search asked for `pcSpecs`. */
      pc?: CataloguePcCheck | null;
    }>;
    getSteamCatalogueTags: (
      language: string
    ) => Promise<{ tags: Record<string, number>; genres: string[] }>;
    getSteamNews: (appId: string) => Promise<SteamNewsItem[]>;
    getPriceRegion: () => Promise<string>;
    getWishlist: () => Promise<WishlistEntry[]>;
    addToWishlist: (
      shop: GameShop,
      objectId: string,
      title?: string
    ) => Promise<void>;
    removeFromWishlist: (shop: GameShop, objectId: string) => Promise<void>;

    /* Notifications */
    publishNewRepacksNotification: (newRepacksCount: number) => Promise<void>;
    getLocalNotifications: () => Promise<LocalNotification[]>;
    getLocalNotificationsCount: () => Promise<number>;
    markLocalNotificationRead: (id: string) => Promise<void>;
    markLocalNotificationUnread: (id: string) => Promise<void>;
    markAllLocalNotificationsRead: () => Promise<void>;
    deleteLocalNotification: (id: string) => Promise<void>;
    clearAllLocalNotifications: () => Promise<void>;
    onLocalNotificationCreated: (
      cb: (notification: LocalNotification) => void
    ) => () => Electron.IpcRenderer;
    onAchievementUnlocked: (
      cb: (
        position?: AchievementCustomNotificationPosition,
        achievements?: AchievementNotificationInfo[]
      ) => void
    ) => () => Electron.IpcRenderer;
    onInAppAchievementUnlocked?: (
      cb: (
        position: AchievementCustomNotificationPosition,
        achievements: AchievementNotificationInfo[]
      ) => void
    ) => () => Electron.IpcRenderer;
    onPrepareAchievementNotification: (
      cb: (request: AchievementNotificationRequest) => void
    ) => () => Electron.IpcRenderer;
    onStartAchievementNotification: (
      cb: (requestId: string) => void
    ) => () => Electron.IpcRenderer;
    achievementNotificationHostReady: () => Promise<void>;
    achievementNotificationContentReady: (requestId: string) => Promise<void>;
    achievementNotificationFinished: (requestId: string) => Promise<void>;
    achievementNotificationFailed: (
      requestId?: string,
      reason?: string
    ) => Promise<void>;
    updateAchievementCustomNotificationWindow: () => Promise<void>;
    showAchievementTestNotification: () => Promise<void>;

    /* Themes */
    addCustomTheme: (theme: Theme) => Promise<void>;
    getAllCustomThemes: () => Promise<Theme[]>;
    deleteAllCustomThemes: () => Promise<void>;
    deleteCustomTheme: (themeId: string) => Promise<void>;
    updateCustomTheme: (themeId: string, code: string) => Promise<void>;
    getCustomThemeById: (themeId: string) => Promise<Theme | null>;
    getActiveCustomTheme: () => Promise<Theme | null>;
    toggleCustomTheme: (themeId: string, isActive: boolean) => Promise<void>;
    copyThemeAchievementSound: (
      themeId: string,
      sourcePath: string
    ) => Promise<void>;
    removeThemeAchievementSound: (themeId: string) => Promise<void>;
    getThemeSoundPath: (themeId: string) => Promise<string | null>;
    getThemeSoundDataUrl: (themeId: string) => Promise<string | null>;
    importThemeSoundFromStore: (
      themeId: string,
      themeName: string,
      storeUrl: string
    ) => Promise<void>;

    /* Editor */
    openEditorWindow: (themeId: string) => Promise<void>;
    onCustomThemeUpdated: (cb: () => void) => () => Electron.IpcRenderer;
    closeEditorWindow: (themeId?: string) => Promise<void>;

    /* Game Launcher Window */
    showGameLauncherWindow: () => Promise<void>;
    closeGameLauncherWindow: () => Promise<void>;
    /** `path` is the page to go to there. */
    openMainWindow: (path?: string) => Promise<void>;
    isMainWindowOpen: () => Promise<boolean>;

    /* Main Window Controls */
    minimizeMainWindow: () => Promise<void>;
    toggleMaximizeMainWindow: () => Promise<void>;
    closeMainWindow: () => Promise<void>;
    isMainWindowMaximized: () => Promise<boolean>;
    onWindowMaximizeChange: (cb: (isMaximized: boolean) => void) => () => void;

    /* Big Picture Window */
    openBigPictureWindow: () => Promise<void>;
    executeSystemPowerAction: (action: SystemPowerAction) => Promise<void>;

    /* Friends Window */
    onProfileUpdated: (cb: () => void) => () => Electron.IpcRenderer;
    onNavigate: (cb: (path: string) => void) => () => Electron.IpcRenderer;

    /* Download Options */
    onNewDownloadOptions: (
      cb: (gamesWithNewOptions: { gameId: string; count: number }[]) => void
    ) => () => Electron.IpcRenderer;

    /* LevelDB Generic CRUD */
    leveldb: {
      get: (
        key: string,
        sublevelName?: string | null,
        valueEncoding?: "json" | "utf8"
      ) => Promise<unknown>;
      put: (
        key: string,
        value: unknown,
        sublevelName?: string | null,
        valueEncoding?: "json" | "utf8"
      ) => Promise<void>;
      del: (key: string, sublevelName?: string | null) => Promise<void>;
      clear: (sublevelName: string) => Promise<void>;
      values: (sublevelName: string) => Promise<unknown[]>;
      iterator: (sublevelName: string) => Promise<[string, unknown][]>;
    };

    /* Transfer Game */
    getAvailableDrives: () => Promise<DriveInfo[]>;
    transferGameFiles: (
      shop: GameShop,
      objectId: string,
      destParent: string
    ) => Promise<{
      ok: boolean;
      error?: string;
      needed?: number;
      available?: number;
      newExePath?: string;
    }>;

    // Cancel for game transfers
    cancelGameTransfer: (shop: GameShop, objectId: string) => Promise<void>;

    /* Event listeners for transfer progress */
    on: (channel: string, listener: (...args) => void) => void;
    off: (channel: string, listener: (...args) => void) => void;
  }

  interface Window {
    electron: Electron;
  }
}
