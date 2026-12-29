// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import { contextBridge, ipcRenderer } from "electron";
import { randomUUID } from "node:crypto";

import type {
  CatalogueSearchPayload,
  SystemPowerAction,
  GameShop,
  BacklogStatus,
  LauncherId,
  DownloadProgress,
  UserPreferences,
  RichPresenceActivity,
  AppUpdaterEvent,
  StartGameDownloadPayload,
  GameRunning,
  UpdateProfileRequest,
  SeedingStatus,
  UserAchievement,
  Theme,
  NotificationSync,
  ShortcutLocation,
  CreateSteamShortcutOptions,
  AchievementCustomNotificationPosition,
  AchievementNotificationInfo,
  AchievementNotificationRequest,
  ProtonVersion,
  TorrentFilesResponse,
  DownloadLayoutState,
  EmulatorSystem,
  EmulatorBinary,
  EmulatorInstallProgress,
  RetroArchCoreName,
  RetroArchCoreInstallProgress,
  RetroArchInstallProgress,
  Ps2MemcardScanInput,
  Ps2MemcardScanProgress,
  Ps2MemoryCardSaveRecord,
  Ps2ExportResult,
  EmulationBackup,
  EmulationSavePlatform,
  MemcardFormatState,
  ArtworkAssetType,
  ArtworkKind,
  ArtworkPage,
  GameArtworkSelection,
  GameLauncherStatusPayload,
  CloudSaveConflictResolution,
  CloudSaveSyncIpcProgressPayload,
  CloudSaveSyncProgressPayload,
  SyncGameCloudSaveResult,
  CloudSaveModalSyncResult,
  AchievementSouvenirSyncStatus,
  SteamSyncState,
  SteamSyncFinishedPayload,
  SteamConnectErrorCode,
  GogSyncState,
  GogSyncFinishedPayload,
  EpicSyncState,
  EpicSyncFinishedPayload,
  ExtractionFailure,
  FomodChoice,
  FomodRequest,
} from "@types";
import type { Downloader } from "@shared";

const fileExplorerApi = {
  readDirectory: (path: string) => ipcRenderer.invoke("readDirectory", path),
  getPathInfo: (path: string) => ipcRenderer.invoke("getPathInfo", path),
  listDrives: () => ipcRenderer.invoke("listDrives"),
};

const invokeCloudSaveOperation = async <TResult = SyncGameCloudSaveResult>(
  channel:
    | "syncGameCloudSave"
    | "syncGameCloudSaveFromModal"
    | "syncCloudSaveAfterCustomPathRebind"
    | "resolveCloudSaveConflict",
  args: unknown[],
  onProgress?: (progress: CloudSaveSyncProgressPayload) => void
) => {
  const operationId = randomUUID();
  const listener = (
    _event: Electron.IpcRendererEvent,
    progress: CloudSaveSyncIpcProgressPayload
  ) => {
    if (progress.operationId === operationId) onProgress?.(progress);
  };
  ipcRenderer.on("on-cloud-save-sync-progress", listener);
  try {
    return (await ipcRenderer.invoke(channel, operationId, ...args)) as TResult;
  } finally {
    ipcRenderer.removeListener("on-cloud-save-sync-progress", listener);
  }
};

type GamesRunning = Pick<GameRunning, "id" | "sessionDurationInMillis">[];

let gamesRunningRequest: Promise<GamesRunning> | null = null;

// Library rows subscribe together, so they share one request.
const getGamesRunningOnce = () => {
  gamesRunningRequest ??= ipcRenderer
    .invoke("getGamesRunning")
    .finally(() => (gamesRunningRequest = null)) as Promise<GamesRunning>;
  return gamesRunningRequest;
};

contextBridge.exposeInMainWorld("electron", {
  syncGameCloudSave: (
    objectId: string,
    shop: GameShop,
    onProgress?: (progress: CloudSaveSyncProgressPayload) => void
  ) =>
    invokeCloudSaveOperation("syncGameCloudSave", [objectId, shop], onProgress),
  syncGameCloudSaveFromModal: (
    objectId: string,
    shop: GameShop,
    approvalId: string | null,
    onProgress?: (progress: CloudSaveSyncProgressPayload) => void
  ) =>
    invokeCloudSaveOperation<CloudSaveModalSyncResult>(
      "syncGameCloudSaveFromModal",
      [objectId, shop, approvalId],
      onProgress
    ),
  syncCloudSaveAfterCustomPathRebind: (
    objectId: string,
    shop: GameShop,
    rawPath: string,
    onProgress?: (progress: CloudSaveSyncProgressPayload) => void
  ) =>
    invokeCloudSaveOperation(
      "syncCloudSaveAfterCustomPathRebind",
      [objectId, shop, rawPath],
      onProgress
    ),
  resolveCloudSaveConflict: (
    objectId: string,
    shop: GameShop,
    resolution: CloudSaveConflictResolution,
    onProgress?: (progress: CloudSaveSyncProgressPayload) => void
  ) =>
    invokeCloudSaveOperation(
      "resolveCloudSaveConflict",
      [objectId, shop, resolution],
      onProgress
    ),
  /* Torrenting */
  startGameDownload: (payload: StartGameDownloadPayload) =>
    ipcRenderer.invoke("startGameDownload", payload),
  saveGlobalTrackers: (
    manual: string[],
    url: string | null,
    appendManual: boolean,
    appendUrl: boolean
  ) =>
    ipcRenderer.invoke(
      "saveGlobalTrackers",
      manual,
      url,
      appendManual,
      appendUrl
    ) as Promise<void>,
  addGameToQueue: (payload: StartGameDownloadPayload) =>
    ipcRenderer.invoke("addGameToQueue", payload),
  clearCompletedDownloads: () => ipcRenderer.invoke("clearCompletedDownloads"),
  cancelGameDownload: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("cancelGameDownload", shop, objectId),
  pauseGameDownload: (shop: GameShop, objectId: string, confirmed?: boolean) =>
    ipcRenderer.invoke("pauseGameDownload", shop, objectId, confirmed),
  getDownloadPauseWarning: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getDownloadPauseWarning", shop, objectId),
  resumeGameDownload: (
    shop: GameShop,
    objectId: string,
    strategy?: "interruptActive" | "queueIfActive"
  ) => ipcRenderer.invoke("resumeGameDownload", shop, objectId, strategy),
  pauseGameSeed: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("pauseGameSeed", shop, objectId),
  resumeGameSeed: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("resumeGameSeed", shop, objectId),
  updateDownloadQueuePosition: (
    shop: GameShop,
    objectId: string,
    direction: "up" | "down"
  ) =>
    ipcRenderer.invoke(
      "updateDownloadQueuePosition",
      shop,
      objectId,
      direction
    ),
  setDownloadQueuePosition: (
    shop: GameShop,
    objectId: string,
    targetIndex: number
  ) =>
    ipcRenderer.invoke("setDownloadQueuePosition", shop, objectId, targetIndex),
  setPausedDownloadPosition: (
    shop: GameShop,
    objectId: string,
    targetIndex: number
  ) =>
    ipcRenderer.invoke(
      "setPausedDownloadPosition",
      shop,
      objectId,
      targetIndex
    ),
  moveDownloadPlacement: (
    shop: GameShop,
    objectId: string,
    targetArea: "hero" | "queue" | "paused",
    targetIndex?: number,
    confirmed?: boolean
  ) =>
    ipcRenderer.invoke(
      "moveDownloadPlacement",
      shop,
      objectId,
      targetArea,
      targetIndex,
      confirmed
    ),
  getDownloadLayoutState: () =>
    ipcRenderer.invoke(
      "getDownloadLayoutState"
    ) as Promise<DownloadLayoutState>,
  onDownloadProgress: (cb: (value: DownloadProgress | null) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: DownloadProgress | null
    ) => cb(value);
    ipcRenderer.on("on-download-progress", listener);
    return () => ipcRenderer.removeListener("on-download-progress", listener);
  },
  onHardDelete: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-hard-delete", listener);
    return () => ipcRenderer.removeListener("on-hard-delete", listener);
  },
  onSeedingStatus: (cb: (value: SeedingStatus[]) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: SeedingStatus[]
    ) => cb(value);
    ipcRenderer.on("on-seeding-status", listener);
    return () => ipcRenderer.removeListener("on-seeding-status", listener);
  },
  getTorrentFiles: (magnet: string) =>
    ipcRenderer.invoke("getTorrentFiles", magnet) as Promise<
      { ok: true; data: TorrentFilesResponse } | { ok: false; error: string }
    >,
  getDebridFiles: (magnet: string, provider: Downloader) =>
    ipcRenderer.invoke("getDebridFiles", magnet, provider) as Promise<
      { ok: true; data: TorrentFilesResponse } | { ok: false; error: string }
    >,

  /* Catalogue */
  getGameShopDetails: (objectId: string, shop: GameShop, language: string) =>
    ipcRenderer.invoke("getGameShopDetails", objectId, shop, language),
  getGameGenres: (
    games: { shop: GameShop; objectId: string }[],
    language: string
  ) => ipcRenderer.invoke("getGameGenres", games, language),
  getRandomGame: () => ipcRenderer.invoke("getRandomGame"),
  getGameStats: (objectId: string, shop: GameShop) =>
    ipcRenderer.invoke("getGameStats", objectId, shop),
  getGameAssets: (
    objectId: string,
    shop: GameShop,
    options?: { forceFresh?: boolean }
  ) => ipcRenderer.invoke("getGameAssets", objectId, shop, options),
  onUpdateAchievements: (
    objectId: string,
    shop: GameShop,
    cb: (achievements: UserAchievement[]) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      achievements: UserAchievement[]
    ) => cb(achievements);
    ipcRenderer.on(`on-update-achievements-${objectId}-${shop}`, listener);
    return () =>
      ipcRenderer.removeListener(
        `on-update-achievements-${objectId}-${shop}`,
        listener
      );
  },

  /* Emulators */
  getEmulatorConfigs: () => ipcRenderer.invoke("getEmulatorConfigs"),
  getRpcs3ConfigRootStatus: () =>
    ipcRenderer.invoke("getRpcs3ConfigRootStatus"),
  setRpcs3ConfigRoot: (root: string) =>
    ipcRenderer.invoke("setRpcs3ConfigRoot", root),
  detectEmulators: () => ipcRenderer.invoke("detectEmulators"),
  detectEmulator: (system: EmulatorSystem) =>
    ipcRenderer.invoke("detectEmulator", system),
  previewEmulatorExecutable: (
    system: EmulatorSystem,
    executablePath?: string | null
  ) => ipcRenderer.invoke("previewEmulatorExecutable", system, executablePath),
  setEmulatorExecutablePath: (
    system: EmulatorSystem,
    executablePath: string | null
  ) => ipcRenderer.invoke("setEmulatorExecutablePath", system, executablePath),
  setEmulatorBiosPath: (system: EmulatorSystem, biosPath: string | null) =>
    ipcRenderer.invoke("setEmulatorBiosPath", system, biosPath),
  addRomFolder: (
    system: EmulatorSystem,
    folderPath: string,
    scanSubfolders: boolean,
    language?: string
  ) =>
    ipcRenderer.invoke(
      "addRomFolder",
      system,
      folderPath,
      scanSubfolders,
      language
    ),
  registerRomFolder: (
    system: EmulatorSystem,
    folderPath: string,
    scanSubfolders: boolean
  ) =>
    ipcRenderer.invoke("registerRomFolder", system, folderPath, scanSubfolders),
  removeRomFolder: (system: EmulatorSystem, folderId: string) =>
    ipcRenderer.invoke("removeRomFolder", system, folderId),
  listEmulatorRoms: (system: EmulatorSystem) =>
    ipcRenderer.invoke("listEmulatorRoms", system),
  toggleRomFolderSubfolders: (
    system: EmulatorSystem,
    folderId: string,
    scanSubfolders: boolean
  ) =>
    ipcRenderer.invoke(
      "toggleRomFolderSubfolders",
      system,
      folderId,
      scanSubfolders
    ),
  rescanEmulator: (system: EmulatorSystem, language?: string) =>
    ipcRenderer.invoke("rescanEmulator", system, language),
  checkPs3Firmware: (executablePath: string | null) =>
    ipcRenderer.invoke("checkPs3Firmware", executablePath),
  checkEmulatorBios: (
    system: EmulatorSystem,
    executablePath: string | null,
    manualBiosPath?: string | null
  ) =>
    ipcRenderer.invoke(
      "checkEmulatorBios",
      system,
      executablePath,
      manualBiosPath ?? null
    ),
  getEmulatorInstallOptions: (binary: EmulatorBinary) =>
    ipcRenderer.invoke("getEmulatorInstallOptions", binary),
  installEmulator: (binary: EmulatorBinary, optionId: string) =>
    ipcRenderer.invoke("installEmulator", binary, optionId),
  onEmulatorInstallProgress: (
    cb: (payload: EmulatorInstallProgress) => void
  ) => {
    const listener = (_event: unknown, payload: EmulatorInstallProgress) =>
      cb(payload);
    ipcRenderer.on("on-emulator-install-progress", listener);
    return () =>
      ipcRenderer.removeListener("on-emulator-install-progress", listener);
  },
  /* RetroArch */
  getRetroArchConfig: () => ipcRenderer.invoke("getRetroArchConfig"),
  detectRetroArch: () => ipcRenderer.invoke("detectRetroArch"),
  previewRetroArchExecutable: (executablePath?: string | null) =>
    ipcRenderer.invoke("previewRetroArchExecutable", executablePath ?? null),
  setRetroArchExecutablePath: (executablePath: string | null) =>
    ipcRenderer.invoke("setRetroArchExecutablePath", executablePath),
  setRetroArchCoresDir: (coresDir: string | null) =>
    ipcRenderer.invoke("setRetroArchCoresDir", coresDir),
  getRetroArchInstallOptions: () =>
    ipcRenderer.invoke("getRetroArchInstallOptions"),
  installRetroArch: (optionId: string) =>
    ipcRenderer.invoke("installRetroArch", optionId),
  installRetroArchCore: (core: RetroArchCoreName) =>
    ipcRenderer.invoke("installRetroArchCore", core),
  installAllRetroArchCores: () =>
    ipcRenderer.invoke("installAllRetroArchCores"),
  onRetroArchCoreInstallProgress: (
    cb: (payload: RetroArchCoreInstallProgress) => void
  ) => {
    const listener = (_event: unknown, payload: RetroArchCoreInstallProgress) =>
      cb(payload);
    ipcRenderer.on("on-retroarch-core-install-progress", listener);
    return () =>
      ipcRenderer.removeListener(
        "on-retroarch-core-install-progress",
        listener
      );
  },
  onRetroArchInstallProgress: (
    cb: (payload: RetroArchInstallProgress) => void
  ) => {
    const listener = (_event: unknown, payload: RetroArchInstallProgress) =>
      cb(payload);
    ipcRenderer.on("on-retroarch-install-progress", listener);
    return () =>
      ipcRenderer.removeListener("on-retroarch-install-progress", listener);
  },
  importRetroArchRoms: (
    folders: { path: string; scanSubfolders: boolean }[],
    language: string
  ) => ipcRenderer.invoke("importRetroArchRoms", folders, language),
  cancelRetroArchImport: (requestId: string) =>
    ipcRenderer.invoke("cancelRetroArchImport", requestId),
  rescanRetroArch: (language?: string) =>
    ipcRenderer.invoke("rescanRetroArch", language),
  listRetroArchRoms: () => ipcRenderer.invoke("listRetroArchRoms"),
  getActiveRetroArchImport: () =>
    ipcRenderer.invoke("getActiveRetroArchImport"),
  previewRetroArchRomFolder: (folderPath: string, scanSubfolders: boolean) =>
    ipcRenderer.invoke("previewRetroArchRomFolder", folderPath, scanSubfolders),
  checkRetroArchExecutable: () =>
    ipcRenderer.invoke("checkRetroArchExecutable"),
  removeRetroArch: () => ipcRenderer.invoke("removeRetroArch"),
  addRetroArchRomFolder: (folderPath: string, scanSubfolders: boolean) =>
    ipcRenderer.invoke("addRetroArchRomFolder", folderPath, scanSubfolders),
  changeRetroArchRomFolder: (folderId: string, newPath: string) =>
    ipcRenderer.invoke("changeRetroArchRomFolder", folderId, newPath),
  removeRetroArchRomFolder: (folderId: string) =>
    ipcRenderer.invoke("removeRetroArchRomFolder", folderId),
  toggleRetroArchSubfolders: (folderId: string, scanSubfolders: boolean) =>
    ipcRenderer.invoke("toggleRetroArchSubfolders", folderId, scanSubfolders),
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
  ) => {
    const channel = "on-retroarch-import-progress";
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) =>
      cb(payload as Parameters<typeof cb>[0]);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  onRetroArchImportStatus: (cb: (importing: boolean) => void) => {
    const channel = "on-retroarch-import-status";
    const listener = (_event: Electron.IpcRendererEvent, importing: boolean) =>
      cb(importing);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  previewRomFolder: (
    system: EmulatorSystem,
    folderPath: string,
    scanSubfolders: boolean
  ) =>
    ipcRenderer.invoke("previewRomFolder", system, folderPath, scanSubfolders),
  getEmulatorRomPaths: (system: EmulatorSystem) =>
    ipcRenderer.invoke("getEmulatorRomPaths", system),
  addEmulatorRomPath: (system: EmulatorSystem, folderPath: string) =>
    ipcRenderer.invoke("addEmulatorRomPath", system, folderPath),
  getRpcs3DefaultSources: () => ipcRenderer.invoke("getRpcs3DefaultSources"),
  removeEmulator: (system: EmulatorSystem) =>
    ipcRenderer.invoke("removeEmulator", system),
  checkEmulatorExecutable: (system: EmulatorSystem) =>
    ipcRenderer.invoke("checkEmulatorExecutable", system),
  importLaunchboxRoms: (
    system: EmulatorSystem,
    folders: { path: string; scanSubfolders: boolean }[],
    language: string
  ) => ipcRenderer.invoke("importLaunchboxRoms", system, folders, language),
  cancelLaunchboxImport: (requestId: string) =>
    ipcRenderer.invoke("cancelLaunchboxImport", requestId),
  scanPs2Memcards: (input: Ps2MemcardScanInput) =>
    ipcRenderer.invoke("scanPs2Memcards", input),
  cancelPs2MemcardScan: (requestId: string) =>
    ipcRenderer.invoke("cancelPs2MemcardScan", requestId),
  onPs2MemcardScanProgress: (
    requestId: string,
    cb: (payload: Ps2MemcardScanProgress) => void
  ) => {
    const channel = `on-ps2-memcard-scan-progress-${requestId}`;
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) =>
      cb(payload as Ps2MemcardScanProgress);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  listPs2MemcardSaves: (): Promise<Ps2MemoryCardSaveRecord[]> =>
    ipcRenderer.invoke("listPs2MemcardSaves"),
  forgetPs2MemcardSave: (cardFilePath: string, folderName: string) =>
    ipcRenderer.invoke("forgetPs2MemcardSave", cardFilePath, folderName),
  forgetPs2MemcardCard: (cardFilePath: string) =>
    ipcRenderer.invoke("forgetPs2MemcardCard", cardFilePath),
  exportPs2Save: (
    cardFilePath: string,
    folderName: string,
    suggestedName: string
  ): Promise<Ps2ExportResult> =>
    ipcRenderer.invoke(
      "exportPs2Save",
      cardFilePath,
      folderName,
      suggestedName
    ),
  scanPs1Memcards: (input: Ps2MemcardScanInput) =>
    ipcRenderer.invoke("scanPs1Memcards", input),
  cancelPs1MemcardScan: (requestId: string) =>
    ipcRenderer.invoke("cancelPs1MemcardScan", requestId),
  onPs1MemcardScanProgress: (
    requestId: string,
    cb: (payload: Ps2MemcardScanProgress) => void
  ) => {
    const channel = `on-ps1-memcard-scan-progress-${requestId}`;
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) =>
      cb(payload as Ps2MemcardScanProgress);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  listPs1MemcardSaves: (): Promise<Ps2MemoryCardSaveRecord[]> =>
    ipcRenderer.invoke("listPs1MemcardSaves"),
  forgetPs1MemcardSave: (cardFilePath: string, identifier: string) =>
    ipcRenderer.invoke("forgetPs1MemcardSave", cardFilePath, identifier),
  forgetPs1MemcardCard: (cardFilePath: string) =>
    ipcRenderer.invoke("forgetPs1MemcardCard", cardFilePath),
  exportPs1Save: (
    cardFilePath: string,
    identifier: string,
    suggestedName: string
  ): Promise<Ps2ExportResult> =>
    ipcRenderer.invoke(
      "exportPs1Save",
      cardFilePath,
      identifier,
      suggestedName
    ),
  listLocalEmulationSaves: (
    platform: EmulationSavePlatform
  ): Promise<Ps2MemoryCardSaveRecord[]> =>
    ipcRenderer.invoke("listLocalEmulationSaves", platform),
  listEmulationBackups: (
    platform: EmulationSavePlatform
  ): Promise<EmulationBackup[]> =>
    ipcRenderer.invoke("listEmulationBackups", platform),
  createEmulationBackup: (
    platform: EmulationSavePlatform,
    source: string,
    title: string
  ): Promise<EmulationBackup> =>
    ipcRenderer.invoke("createEmulationBackup", platform, source, title),
  renameEmulationBackup: (
    platform: EmulationSavePlatform,
    file: string,
    label: string
  ): Promise<void> =>
    ipcRenderer.invoke("renameEmulationBackup", platform, file, label),
  deleteEmulationBackup: (
    platform: EmulationSavePlatform,
    file: string
  ): Promise<void> =>
    ipcRenderer.invoke("deleteEmulationBackup", platform, file),
  restoreEmulationBackup: (
    platform: EmulationSavePlatform,
    file: string
  ): Promise<string> =>
    ipcRenderer.invoke("restoreEmulationBackup", platform, file),
  inspectMemcard: (
    platform: EmulationSavePlatform,
    cardFilePath: string
  ): Promise<MemcardFormatState> =>
    ipcRenderer.invoke("inspectMemcard", platform, cardFilePath),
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
  ) => {
    const channel = "on-classics-import-progress";
    const listener = (_event: Electron.IpcRendererEvent, payload: unknown) =>
      cb(payload as Parameters<typeof cb>[0]);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },

  /* Discord Rich Presence */
  updateRichPresence: (activity: RichPresenceActivity | null) =>
    ipcRenderer.invoke("updateRichPresence", activity),

  /* User preferences */
  getUserPreferences: () => ipcRenderer.invoke("getUserPreferences"),
  updateUserPreferences: (preferences: Partial<UserPreferences>) =>
    ipcRenderer.invoke("updateUserPreferences", preferences),
  onUserPreferencesUpdated: (
    cb: (preferences: UserPreferences | null) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      preferences: UserPreferences | null
    ) => cb(preferences);
    ipcRenderer.on("on-user-preferences-updated", listener);
    return () =>
      ipcRenderer.removeListener("on-user-preferences-updated", listener);
  },
  autoLaunch: (autoLaunchProps: { enabled: boolean; minimized: boolean }) =>
    ipcRenderer.invoke("autoLaunch", autoLaunchProps),
  authenticateRealDebrid: (apiToken: string) =>
    ipcRenderer.invoke("authenticateRealDebrid", apiToken),
  authenticatePremiumize: (apiToken: string) =>
    ipcRenderer.invoke("authenticatePremiumize", apiToken),
  authenticateAllDebrid: (apiToken: string) =>
    ipcRenderer.invoke("authenticateAllDebrid", apiToken),
  authenticateTorBox: (apiToken: string) =>
    ipcRenderer.invoke("authenticateTorBox", apiToken),

  /* Download sources */
  addDownloadSource: (url: string) =>
    ipcRenderer.invoke("addDownloadSource", url),
  removeDownloadSource: (url: string, removeAll?: boolean) =>
    ipcRenderer.invoke("removeDownloadSource", url, removeAll),
  getDownloadSources: () => ipcRenderer.invoke("getDownloadSources"),
  syncDownloadSources: () => ipcRenderer.invoke("syncDownloadSources"),
  getDownloadSourcesCheckBaseline: () =>
    ipcRenderer.invoke("getDownloadSourcesCheckBaseline"),
  getDownloadSourcesSinceValue: () =>
    ipcRenderer.invoke("getDownloadSourcesSinceValue"),

  /* Library */
  setGameHydraPlaytimeEnabled: (
    shop: GameShop,
    objectId: string,
    enabled: boolean
  ) =>
    ipcRenderer.invoke("setGameHydraPlaytimeEnabled", shop, objectId, enabled),
  toggleGameMangohud: (
    shop: GameShop,
    objectId: string,
    autoRunMangohud: boolean
  ) =>
    ipcRenderer.invoke("toggleGameMangohud", shop, objectId, autoRunMangohud),
  toggleGameGamemode: (
    shop: GameShop,
    objectId: string,
    autoRunGamemode: boolean
  ) =>
    ipcRenderer.invoke("toggleGameGamemode", shop, objectId, autoRunGamemode),
  isGamemodeAvailable: () => ipcRenderer.invoke("isGamemodeAvailable"),
  isSteamAppExecutable: (appId: string, executablePath: string) =>
    ipcRenderer.invoke("isSteamAppExecutable", appId, executablePath),
  installGameOnSteam: (steamAppId: string) =>
    ipcRenderer.invoke("installGameOnSteam", steamAppId),
  runRemoteCommand: (action: string, shop: string, objectId: string) =>
    ipcRenderer.invoke("runRemoteCommand", action, shop, objectId),
  isMangohudAvailable: () => ipcRenderer.invoke("isMangohudAvailable"),
  isWinetricksAvailable: () => ipcRenderer.invoke("isWinetricksAvailable"),
  restoreLibrary: (userId: string, rows: unknown[], mirror: boolean) =>
    ipcRenderer.invoke("restoreLibrary", userId, rows, mirror),
  addGameToLibrary: (
    shop: GameShop,
    objectId: string,
    title: string,
    platform?: string | null
  ) => ipcRenderer.invoke("addGameToLibrary", shop, objectId, title, platform),
  addCustomGameToLibrary: (
    title: string,
    executablePath: string,
    iconUrl?: string,
    logoImageUrl?: string,
    libraryHeroImageUrl?: string
  ) =>
    ipcRenderer.invoke(
      "addCustomGameToLibrary",
      title,
      executablePath,
      iconUrl,
      logoImageUrl,
      libraryHeroImageUrl
    ),
  detectLauncherGames: () => ipcRenderer.invoke("detectLauncherGames"),
  importLauncherGames: (selection: { launcher: LauncherId; id: string }[]) =>
    ipcRenderer.invoke("importLauncherGames", selection),
  copyCustomGameAsset: (
    sourcePath: string,
    assetType: "icon" | "logo" | "hero" | "grid"
  ) => ipcRenderer.invoke("copyCustomGameAsset", sourcePath, assetType),
  downloadGameArtwork: (artworkUrl: string): Promise<string | null> =>
    ipcRenderer.invoke("downloadGameArtwork", artworkUrl),
  saveTempFile: (fileName: string, fileData: Uint8Array) =>
    ipcRenderer.invoke("saveTempFile", fileName, fileData),
  deleteTempFile: (filePath: string) =>
    ipcRenderer.invoke("deleteTempFile", filePath),
  cleanupUnusedAssets: () => ipcRenderer.invoke("cleanupUnusedAssets"),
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
  }) => ipcRenderer.invoke("updateCustomGame", params),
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
  }) => ipcRenderer.invoke("updateGameCustomAssets", params),
  getGameArtwork: (
    shop: GameShop,
    objectId: string,
    kind: ArtworkKind,
    page?: number
  ): Promise<ArtworkPage | null> =>
    ipcRenderer.invoke("getGameArtwork", shop, objectId, kind, page),
  getCoverPoster: (url: string): Promise<string | null> =>
    ipcRenderer.invoke("getCoverPoster", url),
  getGameArtworkSelection: (
    shop: GameShop,
    objectId: string
  ): Promise<GameArtworkSelection | null> =>
    ipcRenderer.invoke("getGameArtworkSelection", shop, objectId),
  setGameArtworkSelection: (params: {
    shop: GameShop;
    objectId: string;
    type: ArtworkAssetType;
    url?: string;
    artworkId?: number;
    clear?: boolean;
  }): Promise<GameArtworkSelection | null> =>
    ipcRenderer.invoke("setGameArtworkSelection", params),
  createGameShortcut: (
    shop: GameShop,
    objectId: string,
    location: ShortcutLocation
  ) => ipcRenderer.invoke("createGameShortcut", shop, objectId, location),
  updateExecutablePath: (
    shop: GameShop,
    objectId: string,
    executablePath: string | null
  ) =>
    ipcRenderer.invoke("updateExecutablePath", shop, objectId, executablePath),
  updateTrackingExecutablePaths: (
    shop: GameShop,
    objectId: string,
    trackingExecutablePaths: string[]
  ) =>
    ipcRenderer.invoke(
      "updateTrackingExecutablePaths",
      shop,
      objectId,
      trackingExecutablePaths
    ),
  addGameToFavorites: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("addGameToFavorites", shop, objectId),
  removeGameFromFavorites: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("removeGameFromFavorites", shop, objectId),
  assignGameToCollection: (
    shop: GameShop,
    objectId: string,
    collectionIds: string[]
  ) =>
    ipcRenderer.invoke("assignGameToCollection", shop, objectId, collectionIds),
  setGameBacklogStatus: (
    shop: GameShop,
    objectId: string,
    status: BacklogStatus | null
  ) => ipcRenderer.invoke("setGameBacklogStatus", shop, objectId, status),
  setGameVisibility: (
    shop: GameShop,
    objectId: string,
    field: "isHiddenFromOthers" | "isConcealed",
    value: boolean
  ): Promise<{ isHiddenFromOthers: boolean; isConcealed: boolean }> =>
    ipcRenderer.invoke("setGameVisibility", shop, objectId, field, value),
  clearNewDownloadOptions: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("clearNewDownloadOptions", shop, objectId),
  toggleGamePin: (shop: GameShop, objectId: string, pinned: boolean) =>
    ipcRenderer.invoke("toggleGamePin", shop, objectId, pinned),
  setGameDedupeExcluded: (
    shop: GameShop,
    objectId: string,
    excluded: boolean
  ) => ipcRenderer.invoke("setGameDedupeExcluded", shop, objectId, excluded),
  updateGameSteamAppId: (
    shop: GameShop,
    objectId: string,
    steamAppId: string | null
  ) => ipcRenderer.invoke("updateGameSteamAppId", shop, objectId, steamAppId),
  updateLaunchOptions: (
    shop: GameShop,
    objectId: string,
    launchOptions: string | null
  ) => ipcRenderer.invoke("updateLaunchOptions", shop, objectId, launchOptions),

  selectGameWinePrefix: (
    shop: GameShop,
    objectId: string,
    winePrefixPath: string | null
  ) =>
    ipcRenderer.invoke("selectGameWinePrefix", shop, objectId, winePrefixPath),
  selectGameProtonPath: (
    shop: GameShop,
    objectId: string,
    protonPath: string | null
  ) => ipcRenderer.invoke("selectGameProtonPath", shop, objectId, protonPath),
  getInstalledProtonVersions: () =>
    ipcRenderer.invoke("getInstalledProtonVersions") as Promise<
      ProtonVersion[]
    >,
  getGameLaunchProtonVersion: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getGameLaunchProtonVersion", shop, objectId),
  verifyExecutablePathInUse: (executablePath: string) =>
    ipcRenderer.invoke("verifyExecutablePathInUse", executablePath),
  getLibrary: (includeConcealed = false) =>
    ipcRenderer.invoke("getLibrary", includeConcealed),
  getHiddenLibrary: () => ipcRenderer.invoke("getHiddenLibrary"),
  refreshLibraryAssets: () => ipcRenderer.invoke("refreshLibraryAssets"),
  getRemoteLibrarySyncState: () =>
    ipcRenderer.invoke("getRemoteLibrarySyncState"),
  getClassicsImportStatus: (): Promise<boolean> =>
    ipcRenderer.invoke("getClassicsImportStatus"),
  getActiveClassicsImport: (): Promise<{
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
  } | null> => ipcRenderer.invoke("getActiveClassicsImport"),
  openGameInstaller: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("openGameInstaller", shop, objectId),
  hasGameInstaller: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("hasGameInstaller", shop, objectId),
  hasDownloadFolder: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("hasDownloadFolder", shop, objectId),
  getExecutablePickerPath: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getExecutablePickerPath", shop, objectId),
  openGameInstallerPath: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("openGameInstallerPath", shop, objectId),
  openGameWinetricks: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("openGameWinetricks", shop, objectId),
  openGameExecutablePath: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("openGameExecutablePath", shop, objectId),
  getGameSaveFolder: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getGameSaveFolder", shop, objectId),
  openGameSaveFolder: (
    shop: GameShop,
    objectId: string,
    saveFolderPath: string
  ) => ipcRenderer.invoke("openGameSaveFolder", shop, objectId, saveFolderPath),
  saveMessappKey: (accessToken: string, privateJwk: string) =>
    ipcRenderer.invoke("saveMessappKey", accessToken, privateJwk),
  loadMessappKey: (accessToken: string) =>
    ipcRenderer.invoke("loadMessappKey", accessToken),
  clearMessappKey: (accessToken: string) =>
    ipcRenderer.invoke("clearMessappKey", accessToken),
  /* Chat encryption (new format): Rust holds every key; only plain text crosses. */
  chatDeleteAccount: (accessToken: string) =>
    ipcRenderer.invoke("chatDeleteAccount", accessToken),
  chatStatus: (accessToken: string) =>
    ipcRenderer.invoke("chatStatus", accessToken),
  chatSetup: (accessToken: string, deviceName: string) =>
    ipcRenderer.invoke("chatSetup", accessToken, deviceName),
  chatRestore: (accessToken: string, code: string, deviceName: string) =>
    ipcRenderer.invoke("chatRestore", accessToken, code, deviceName),
  chatNewRecoveryCode: (accessToken: string) =>
    ipcRenderer.invoke("chatNewRecoveryCode", accessToken),
  chatSaveRecoveryCode: (code: string) =>
    ipcRenderer.invoke("chatSaveRecoveryCode", code),
  chatDevices: (accessToken: string) =>
    ipcRenderer.invoke("chatDevices", accessToken),
  chatRemoveDevice: (accessToken: string, deviceId: string) =>
    ipcRenderer.invoke("chatRemoveDevice", accessToken, deviceId),
  chatSend: (
    accessToken: string,
    roomId: string,
    content: unknown,
    messageId?: string
  ) => ipcRenderer.invoke("chatSend", accessToken, roomId, content, messageId),
  chatImportAll: (accessToken: string) =>
    ipcRenderer.invoke("chatImportAll", accessToken),
  chatSync: (accessToken: string) =>
    ipcRenderer.invoke("chatSync", accessToken),
  chatHistory: (
    accessToken: string,
    roomId: string,
    before?: number,
    beforeId?: string
  ) => ipcRenderer.invoke("chatHistory", accessToken, roomId, before, beforeId),
  chatPreview: (accessToken: string, roomId: string, messageId: string) =>
    ipcRenderer.invoke("chatPreview", accessToken, roomId, messageId),
  /** `picture` is the https address of the sender's picture. */
  showChatNotification: (
    title: string,
    body: string,
    picture?: string,
    isCall?: boolean
  ) => ipcRenderer.invoke("showChatNotification", title, body, picture, isCall),
  chatSearch: (accessToken: string, query: string, roomId?: string) =>
    ipcRenderer.invoke("chatSearch", accessToken, query, roomId),
  chatCollection: (
    accessToken: string,
    roomId: string,
    which: "pinned" | "files"
  ) => ipcRenderer.invoke("chatCollection", accessToken, roomId, which),
  announceChatRooms: (rooms: string[]) =>
    ipcRenderer.invoke("announceChatRooms", rooms),
  onChatRoomsChanged: (cb: (rooms: string[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, rooms: string[]) =>
      cb(rooms);
    ipcRenderer.on("on-chat-rooms-changed", listener);
    return () => ipcRenderer.removeListener("on-chat-rooms-changed", listener);
  },
  chatPeerReady: (accessToken: string, peerId: string) =>
    ipcRenderer.invoke("chatPeerReady", accessToken, peerId),
  chatSafetyNumber: (accessToken: string, peerId: string) =>
    ipcRenderer.invoke("chatSafetyNumber", accessToken, peerId),
  chatVerify: (accessToken: string, peerId: string, number: string | null) =>
    ipcRenderer.invoke("chatVerify", accessToken, peerId, number),
  chatAcceptKey: (accessToken: string, peerId: string) =>
    ipcRenderer.invoke("chatAcceptKey", accessToken, peerId),
  chatSendFile: (accessToken: string, roomId: string, file: unknown) =>
    ipcRenderer.invoke("chatSendFile", accessToken, roomId, file),
  chatGroupCreate: (accessToken: string, name: string, members: string[]) =>
    ipcRenderer.invoke("chatGroupCreate", accessToken, name, members),
  chatGroupSend: (
    accessToken: string,
    roomId: string,
    content: unknown,
    messageId?: string
  ) =>
    ipcRenderer.invoke(
      "chatGroupSend",
      accessToken,
      roomId,
      content,
      messageId
    ),
  chatGroupSendFile: (accessToken: string, roomId: string, file: unknown) =>
    ipcRenderer.invoke("chatGroupSendFile", accessToken, roomId, file),
  chatGroupSync: (accessToken: string, roomId: string) =>
    ipcRenderer.invoke("chatGroupSync", accessToken, roomId),
  chatGroupAdd: (accessToken: string, roomId: string, members: string[]) =>
    ipcRenderer.invoke("chatGroupAdd", accessToken, roomId, members),
  chatGroupRemove: (accessToken: string, roomId: string, member: string) =>
    ipcRenderer.invoke("chatGroupRemove", accessToken, roomId, member),
  chatGroupLeave: (accessToken: string, roomId: string) =>
    ipcRenderer.invoke("chatGroupLeave", accessToken, roomId),
  chatFile: (
    accessToken: string,
    roomId: string,
    messageId: string,
    index: number
  ) => ipcRenderer.invoke("chatFile", accessToken, roomId, messageId, index),
  chatSaveFile: (
    accessToken: string,
    roomId: string,
    messageId: string,
    index: number
  ) =>
    ipcRenderer.invoke("chatSaveFile", accessToken, roomId, messageId, index),
  chatLinkPreview: (url: string) => ipcRenderer.invoke("chatLinkPreview", url),
  getGraphicsOverview: (games: { shop: GameShop; objectId: string }[]) =>
    ipcRenderer.invoke("getGraphicsOverview", games),
  getGameUpscalers: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getGameUpscalers", shop, objectId),
  getDxvkStatus: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getDxvkStatus", shop, objectId),
  installDxvk: (
    shop: GameShop,
    objectId: string,
    build: string,
    version?: string
  ) => ipcRenderer.invoke("installDxvk", shop, objectId, build, version),
  getGraphicsReleases: (tool: string) =>
    ipcRenderer.invoke("getGraphicsReleases", tool),
  getGraphicsCache: () => ipcRenderer.invoke("getGraphicsCache"),
  deleteGraphicsCache: (id: string) =>
    ipcRenderer.invoke("deleteGraphicsCache", id),
  uninstallDxvk: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("uninstallDxvk", shop, objectId),
  getGpuVendor: () => ipcRenderer.invoke("getGpuVendor"),
  getOptiscalerGpu: () => ipcRenderer.invoke("getOptiscalerGpu"),
  getOptiscalerStatus: (shop: GameShop, objectId: string, proxy?: string) =>
    ipcRenderer.invoke("getOptiscalerStatus", shop, objectId, proxy),
  installOptiscaler: (
    shop: GameShop,
    objectId: string,
    proxy: string,
    version?: string
  ) => ipcRenderer.invoke("installOptiscaler", shop, objectId, proxy, version),
  uninstallOptiscaler: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("uninstallOptiscaler", shop, objectId),
  getModSupport: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getModSupport", shop, objectId),
  getModdableGames: (
    games: { shop: GameShop; objectId: string; title: string }[]
  ) => ipcRenderer.invoke("getModdableGames", games),
  getModOverview: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getModOverview", shop, objectId),
  searchMods: (
    shop: GameShop,
    objectId: string,
    options: Record<string, unknown>
  ) => ipcRenderer.invoke("searchMods", shop, objectId, options),
  getModDetails: (shop: GameShop, objectId: string, id: string) =>
    ipcRenderer.invoke("getModDetails", shop, objectId, id),
  installMod: (shop: GameShop, objectId: string, id: string) =>
    ipcRenderer.invoke("installMod", shop, objectId, id),
  removeMod: (shop: GameShop, objectId: string, id: string) =>
    ipcRenderer.invoke("removeMod", shop, objectId, id),
  setModEnabled: (
    shop: GameShop,
    objectId: string,
    id: string,
    enabled: boolean
  ) => ipcRenderer.invoke("setModEnabled", shop, objectId, id, enabled),
  moveMod: (shop: GameShop, objectId: string, id: string, index: number) =>
    ipcRenderer.invoke("moveMod", shop, objectId, id, index),
  updateMods: (shop: GameShop, objectId: string, ids: string[]) =>
    ipcRenderer.invoke("updateMods", shop, objectId, ids),
  switchModProfile: (shop: GameShop, objectId: string, name: string) =>
    ipcRenderer.invoke("switchModProfile", shop, objectId, name),
  activateMods: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("activateMods", shop, objectId),
  disableMods: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("disableMods", shop, objectId),
  importGaleMods: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("importGaleMods", shop, objectId),
  importNexusAppMods: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("importNexusAppMods", shop, objectId),
  installSmapi: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("installSmapi", shop, objectId),
  getModHealth: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getModHealth", shop, objectId),
  getNexusAccount: () => ipcRenderer.invoke("getNexusAccount"),
  setNexusApiKey: (key: string) => ipcRenderer.invoke("setNexusApiKey", key),
  clearNexusApiKey: () => ipcRenderer.invoke("clearNexusApiKey"),
  getNxmHandler: () => ipcRenderer.invoke("getNxmHandler"),
  setNxmHandler: () => ipcRenderer.invoke("setNxmHandler"),
  getPendingFomods: (): Promise<FomodRequest[]> =>
    ipcRenderer.invoke("getPendingFomods"),
  answerFomod: (id: string, choice: FomodChoice | null) =>
    ipcRenderer.invoke("answerFomod", id, choice),
  onNexusFomod: (cb: (request: FomodRequest) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      request: FomodRequest
    ) => cb(request);
    ipcRenderer.on("on-nexus-fomod", listener);
    return () => ipcRenderer.removeListener("on-nexus-fomod", listener);
  },
  openNexusPage: (url: string) => ipcRenderer.invoke("openNexusPage", url),
  onModsChanged: (
    cb: (value: { shop: GameShop; objectId: string }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: { shop: GameShop; objectId: string }
    ) => cb(value);
    ipcRenderer.on("on-mods-changed", listener);
    return () => ipcRenderer.removeListener("on-mods-changed", listener);
  },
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
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: Parameters<typeof cb>[0]
    ) => cb(value);
    ipcRenderer.on("on-nexus-download", listener);
    return () => ipcRenderer.removeListener("on-nexus-download", listener);
  },
  setOptiPatcher: (shop: GameShop, objectId: string, enabled: boolean) =>
    ipcRenderer.invoke("setOptiPatcher", shop, objectId, enabled),
  getOptiscalerProfiles: () => ipcRenderer.invoke("getOptiscalerProfiles"),
  saveOptiscalerProfile: (
    id: string | null,
    name: string,
    values: Record<string, string>
  ) => ipcRenderer.invoke("saveOptiscalerProfile", id, name, values),
  deleteOptiscalerProfile: (id: string) =>
    ipcRenderer.invoke("deleteOptiscalerProfile", id),
  applyOptiscalerProfile: (shop: GameShop, objectId: string, id: string) =>
    ipcRenderer.invoke("applyOptiscalerProfile", shop, objectId, id),
  cleanupOptiscaler: (shop: GameShop, objectId: string, apply: boolean) =>
    ipcRenderer.invoke("cleanupOptiscaler", shop, objectId, apply),
  getOptiscalerConfig: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getOptiscalerConfig", shop, objectId),
  setOptiscalerConfig: (
    shop: GameShop,
    objectId: string,
    key: string,
    value: string
  ) => ipcRenderer.invoke("setOptiscalerConfig", shop, objectId, key, value),
  openGame: (
    shop: GameShop,
    objectId: string,
    executablePath: string,
    launchOptions?: string | null
  ) =>
    ipcRenderer.invoke(
      "openGame",
      shop,
      objectId,
      executablePath,
      launchOptions
    ),
  openClassicsGame: (
    shop: GameShop,
    objectId: string,
    discPath?: string,
    force?: boolean
  ) => ipcRenderer.invoke("openClassicsGame", shop, objectId, discPath, force),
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
  ) => ipcRenderer.invoke("updateClassicsDisc", shop, objectId, patch),
  getEmulatorRomExtensions: (system: EmulatorSystem) =>
    ipcRenderer.invoke("getEmulatorRomExtensions", system),
  closeGame: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("closeGame", shop, objectId),
  removeGameFromLibrary: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("removeGameFromLibrary", shop, objectId),
  removeGame: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("removeGame", shop, objectId),
  deleteGameFolder: (
    shop: GameShop,
    objectId: string,
    options?: { deleteSourceArchive?: boolean }
  ) => ipcRenderer.invoke("deleteGameFolder", shop, objectId, options),
  recheckInstalledExecutable: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("recheckInstalledExecutable", shop, objectId),
  hasSourceArchive: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("hasSourceArchive", shop, objectId),
  getGameByObjectId: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getGameByObjectId", shop, objectId),
  resetGameAchievements: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("resetGameAchievements", shop, objectId),
  changeGamePlayTime: (shop: GameShop, objectId: string, playtime: number) =>
    ipcRenderer.invoke("changeGamePlayTime", shop, objectId, playtime),
  resetGamePlayTime: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("resetGamePlayTime", shop, objectId),
  extractGameDownload: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("extractGameDownload", shop, objectId),
  scanInstalledGames: (
    additionalDirectories?: string[],
    includeDefaultDirectories?: boolean,
    addGamesToLibrary?: boolean,
    requestId?: string
  ) =>
    ipcRenderer.invoke(
      "scanInstalledGames",
      additionalDirectories,
      includeDefaultDirectories,
      addGamesToLibrary,
      requestId
    ),
  cancelScanInstalledGames: (requestId: string) =>
    ipcRenderer.invoke("cancelScanInstalledGames", requestId),
  addScannedGames: (picks: { objectId: string; executablePath: string }[]) =>
    ipcRenderer.invoke("addScannedGames", picks),
  getDefaultWinePrefixSelectionPath: () =>
    ipcRenderer.invoke("getDefaultWinePrefixSelectionPath"),
  createSteamShortcut: (
    shop: GameShop,
    objectId: string,
    options?: CreateSteamShortcutOptions
  ) => ipcRenderer.invoke("createSteamShortcut", shop, objectId, options),
  deleteSteamShortcut: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("deleteSteamShortcut", shop, objectId),
  checkSteamShortcut: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("checkSteamShortcut", shop, objectId),
  getGamesRunning: () => ipcRenderer.invoke("getGamesRunning"),
  onGamesRunning: (
    cb: (
      gamesRunning: Pick<GameRunning, "id" | "sessionDurationInMillis">[]
    ) => void
  ) => {
    // The running list comes every 2 s, and an empty one only once, so a new
    // page asks for it. An event that arrives first is newer than the answer.
    let settled = false;
    const listener = (_event: Electron.IpcRendererEvent, gamesRunning) => {
      settled = true;
      cb(gamesRunning);
    };
    ipcRenderer.on("on-games-running", listener);
    getGamesRunningOnce()
      .then((gamesRunning) => {
        if (!settled) cb(gamesRunning);
      })
      .catch(() => undefined);
    return () => {
      settled = true;
      ipcRenderer.removeListener("on-games-running", listener);
    };
  },
  onLibraryBatchComplete: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-library-batch-complete", listener);
    return () =>
      ipcRenderer.removeListener("on-library-batch-complete", listener);
  },
  onRemoteLibrarySyncStateChange: (cb: (syncing: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, syncing: boolean) =>
      cb(syncing);
    ipcRenderer.on("on-remote-library-sync-state", listener);
    return () =>
      ipcRenderer.removeListener("on-remote-library-sync-state", listener);
  },
  onDownloadsUpdated: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-downloads-updated", listener);
    return () => ipcRenderer.removeListener("on-downloads-updated", listener);
  },
  onClassicsImportStatus: (cb: (importing: boolean) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, importing: boolean) =>
      cb(importing);
    ipcRenderer.on("on-classics-import-status", listener);
    return () =>
      ipcRenderer.removeListener("on-classics-import-status", listener);
  },
  onGameInstallerClosed: (
    cb: (shop: GameShop, objectId: string, executableFound: boolean) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      shop: GameShop,
      objectId: string,
      executableFound: boolean
    ) => cb(shop, objectId, executableFound);
    ipcRenderer.on("on-game-installer-closed", listener);
    return () =>
      ipcRenderer.removeListener("on-game-installer-closed", listener);
  },
  onExtractionComplete: (cb: (shop: GameShop, objectId: string) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      shop: GameShop,
      objectId: string
    ) => cb(shop, objectId);
    ipcRenderer.on("on-extraction-complete", listener);
    return () => ipcRenderer.removeListener("on-extraction-complete", listener);
  },
  onExtractionProgress: (
    cb: (shop: GameShop, objectId: string, progress: number) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      shop: GameShop,
      objectId: string,
      progress: number
    ) => cb(shop, objectId, progress);
    ipcRenderer.on("on-extraction-progress", listener);
    return () => ipcRenderer.removeListener("on-extraction-progress", listener);
  },
  onExtractionFailed: (
    cb: (
      shop: GameShop,
      objectId: string,
      failure: ExtractionFailure | null
    ) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      shop: GameShop,
      objectId: string,
      failure: ExtractionFailure | null
    ) => cb(shop, objectId, failure);
    ipcRenderer.on("on-extraction-failed", listener);
    return () => ipcRenderer.removeListener("on-extraction-failed", listener);
  },
  onDownloadHalted: (cb: (gameTitle: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, gameTitle: string) =>
      cb(gameTitle);
    ipcRenderer.on("on-download-halted", listener);
    return () => ipcRenderer.removeListener("on-download-halted", listener);
  },
  onGameExecutableNotFound: (
    cb: (shop: GameShop, objectId: string) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      shop: GameShop,
      objectId: string
    ) => cb(shop, objectId);
    ipcRenderer.on("on-game-executable-not-found", listener);
    return () =>
      ipcRenderer.removeListener("on-game-executable-not-found", listener);
  },
  getBundledGameSetup: (objectId: string) =>
    ipcRenderer.invoke("getBundledGameSetup", objectId),
  openBundledGameLauncher: (objectId: string) =>
    ipcRenderer.invoke("openBundledGameLauncher", objectId),
  downloadBundledGame: (objectId: string) =>
    ipcRenderer.invoke("downloadBundledGame", objectId),
  onBundledGameProgress: (
    cb: (progress: {
      id: string;
      phase: "downloading" | "extracting";
      percent: number;
    }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      progress: {
        id: string;
        phase: "downloading" | "extracting";
        percent: number;
      }
    ) => cb(progress);
    ipcRenderer.on("on-bundled-game-progress", listener);
    return () =>
      ipcRenderer.removeListener("on-bundled-game-progress", listener);
  },
  openHydraBackupsFolder: () => ipcRenderer.invoke("openHydraBackupsFolder"),
  importHydraBackup: () => ipcRenderer.invoke("importHydraBackup"),
  getPlaytimeSummary: () => ipcRenderer.invoke("getPlaytimeSummary"),
  getAllPlaySessions: () => ipcRenderer.invoke("getAllPlaySessions"),
  getPlaySessions: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getPlaySessions", shop, objectId),
  listLocalSaveBackups: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("listLocalSaveBackups", shop, objectId),
  createLocalSaveBackup: (shop: GameShop, objectId: string, label?: string) =>
    ipcRenderer.invoke("createLocalSaveBackup", shop, objectId, label),
  restoreLocalSaveBackup: (shop: GameShop, objectId: string, file: string) =>
    ipcRenderer.invoke("restoreLocalSaveBackup", shop, objectId, file),
  deleteLocalSaveBackup: (shop: GameShop, objectId: string, file: string) =>
    ipcRenderer.invoke("deleteLocalSaveBackup", shop, objectId, file),
  openLocalSaveBackupsFolder: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("openLocalSaveBackupsFolder", shop, objectId),
  getSaveBackupsDir: () => ipcRenderer.invoke("getSaveBackupsDir"),
  selectSaveBackupsDir: () => ipcRenderer.invoke("selectSaveBackupsDir"),
  connectGoogleDrive: () => ipcRenderer.invoke("connectGoogleDrive"),
  disconnectGoogleDrive: () => ipcRenderer.invoke("disconnectGoogleDrive"),
  getGoogleDriveStatus: () => ipcRenderer.invoke("getGoogleDriveStatus"),
  listDriveSaveBackups: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("listDriveSaveBackups", shop, objectId),
  uploadSaveBackupToDrive: (shop: GameShop, objectId: string, file: string) =>
    ipcRenderer.invoke("uploadSaveBackupToDrive", shop, objectId, file),
  downloadDriveSaveBackup: (
    shop: GameShop,
    objectId: string,
    driveFileId: string
  ) =>
    ipcRenderer.invoke("downloadDriveSaveBackup", shop, objectId, driveFileId),
  deleteDriveSaveBackup: (driveFileId: string) =>
    ipcRenderer.invoke("deleteDriveSaveBackup", driveFileId),
  setAutomaticCloudSync: (shop: GameShop, objectId: string, enabled: boolean) =>
    ipcRenderer.invoke("setAutomaticCloudSync", shop, objectId, enabled),
  onBundledGameSetupRequired: (cb: (objectId: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, objectId: string) =>
      cb(objectId);
    ipcRenderer.on("on-bundled-game-setup-required", listener);
    return () =>
      ipcRenderer.removeListener("on-bundled-game-setup-required", listener);
  },
  onBundledGameLaunchError: (
    cb: (objectId: string, problems: string[]) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      objectId: string,
      problems: string[]
    ) => cb(objectId, problems);
    ipcRenderer.on("on-bundled-game-launch-error", listener);
    return () =>
      ipcRenderer.removeListener("on-bundled-game-launch-error", listener);
  },
  onArchiveDeletionPrompt: (cb: (archivePaths: string[]) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      archivePaths: string[]
    ) => cb(archivePaths);
    ipcRenderer.on("on-archive-deletion-prompt", listener);
    return () =>
      ipcRenderer.removeListener("on-archive-deletion-prompt", listener);
  },
  deleteArchive: (filePath: string) =>
    ipcRenderer.invoke("deleteArchive", filePath),

  /* Hardware */
  getDiskFreeSpace: (path: string) =>
    ipcRenderer.invoke("getDiskFreeSpace", path),
  checkFolderWritePermission: (path: string) =>
    ipcRenderer.invoke("checkFolderWritePermission", path),
  getNetworkInterfaces: () => ipcRenderer.invoke("getNetworkInterfaces"),

  /* Cloud save */

  /* Clipboard (renderer-side `navigator.clipboard.*` is deprecated in Electron 40+;
     direct `electron.clipboard` access from preload is also deprecated, so go through main via IPC) */
  clipboard: {
    writeText: (text: string) =>
      ipcRenderer.invoke("clipboardWriteText", text) as Promise<void>,
  },

  /* Misc */
  ping: () => ipcRenderer.invoke("ping"),
  getVersion: () => ipcRenderer.invoke("getVersion"),
  getNoctaliaTheme: () => ipcRenderer.invoke("getNoctaliaTheme"),
  getDefaultDownloadsPath: () => ipcRenderer.invoke("getDefaultDownloadsPath"),
  getLocalScreenshots: () => ipcRenderer.invoke("getLocalScreenshots"),
  getLocalScreenshotsForGame: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getLocalScreenshotsForGame", shop, objectId),
  deleteLocalScreenshotForGame: (
    shop: GameShop,
    objectId: string,
    path: string
  ) => ipcRenderer.invoke("deleteLocalScreenshotForGame", shop, objectId, path),
  getScreenshotCommand: () => ipcRenderer.invoke("getScreenshotCommand"),
  getOverlayCommand: () => ipcRenderer.invoke("getOverlayCommand"),
  overlayReady: () => ipcRenderer.invoke("overlayReady"),
  closeOverlay: () => ipcRenderer.invoke("closeOverlay"),
  overlayBrowser: (command: unknown) =>
    ipcRenderer.invoke("overlayBrowser", command),
  onOverlayBrowser: (
    cb: (page: { url: string; loading: boolean; blocking: boolean }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      page: { url: string; loading: boolean; blocking: boolean }
    ) => cb(page);
    ipcRenderer.on("on-overlay-browser", listener);
    return () => {
      ipcRenderer.removeListener("on-overlay-browser", listener);
    };
  },
  publishCall: (view: unknown) => ipcRenderer.invoke("publishCall", view),
  openCallPath: (relay: unknown) => ipcRenderer.invoke("openCallPath", relay),
  joinCallPath: (id: number, ends: unknown) =>
    ipcRenderer.invoke("joinCallPath", id, ends),
  closeCallPath: (id: number) => ipcRenderer.invoke("closeCallPath", id),
  startScreenShare: () => ipcRenderer.invoke("startScreenShare"),
  stopScreenShare: (name: string) =>
    ipcRenderer.invoke("stopScreenShare", name),
  onScreenShareEnded: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on("on-screen-share-ended", listener);
    return () => ipcRenderer.removeListener("on-screen-share-ended", listener);
  },
  onScreenSound: (cb: (samples: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, samples: string) =>
      cb(samples);
    ipcRenderer.on("on-screen-sound", listener);
    return () => ipcRenderer.removeListener("on-screen-sound", listener);
  },
  getHud: () => ipcRenderer.invoke("getHud"),
  hudReady: (label: string) => ipcRenderer.invoke("hudReady", label),
  pinScreen: (pin: unknown) => ipcRenderer.invoke("pinScreen", pin),
  sendScreenSignal: (label: string, signal: unknown) =>
    ipcRenderer.invoke("sendScreenSignal", label, signal),
  onScreenSignal: (cb: (signal: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, signal: unknown) =>
      cb(signal);
    ipcRenderer.on("on-screen-signal", listener);
    return () => ipcRenderer.removeListener("on-screen-signal", listener);
  },
  onHudChanged: (cb: (view: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, view: unknown) =>
      cb(view);
    ipcRenderer.on("on-hud-changed", listener);
    return () => ipcRenderer.removeListener("on-hud-changed", listener);
  },
  sendCallCommand: (command: unknown) =>
    ipcRenderer.invoke("sendCallCommand", command),
  onCallCommand: (cb: (command: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, command: unknown) =>
      cb(command);
    ipcRenderer.on("on-call-command", listener);
    return () => ipcRenderer.removeListener("on-call-command", listener);
  },
  getScreenshotsPath: () => ipcRenderer.invoke("getScreenshotsPath"),
  getAchievementSouvenirSyncStatus: () =>
    ipcRenderer.invoke("getAchievementSouvenirSyncStatus"),
  getAchievementSouvenirSyncDetails: () =>
    ipcRenderer.invoke("getAchievementSouvenirSyncDetails"),
  retryAchievementSouvenirSync: () =>
    ipcRenderer.invoke("retryAchievementSouvenirSync"),
  cleanupAchievementSouvenirSync: () =>
    ipcRenderer.invoke("cleanupAchievementSouvenirSync"),
  onAchievementSouvenirSyncStatus: (
    cb: (status: AchievementSouvenirSyncStatus) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      status: AchievementSouvenirSyncStatus
    ) => cb(status);
    ipcRenderer.on("on-achievement-souvenir-sync-status", listener);
    return () =>
      ipcRenderer.removeListener(
        "on-achievement-souvenir-sync-status",
        listener
      );
  },
  onAchievementSouvenirSyncCompleted: (cb: (syncedCount: number) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, syncedCount: number) =>
      cb(syncedCount);
    ipcRenderer.on("on-achievement-souvenir-sync-completed", listener);
    return () =>
      ipcRenderer.removeListener(
        "on-achievement-souvenir-sync-completed",
        listener
      );
  },
  onAchievementSouvenirScreenshotsMissing: (cb: (count: number) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, count: number) =>
      cb(count);
    ipcRenderer.on("on-achievement-souvenir-screenshots-missing", listener);
    return () =>
      ipcRenderer.removeListener(
        "on-achievement-souvenir-screenshots-missing",
        listener
      );
  },
  openFolder: (folderPath: string) =>
    ipcRenderer.invoke("openFolder", folderPath),
  getAppSessionId: () => ipcRenderer.invoke("getAppSessionId"),
  isStaging: () => ipcRenderer.invoke("isStaging"),
  isPortableVersion: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
  openExternal: (src: string) => ipcRenderer.invoke("openExternal", src),
  showOpenDialog: (options: Electron.OpenDialogOptions) =>
    ipcRenderer.invoke("showOpenDialog", options),
  ...fileExplorerApi,
  showItemInFolder: (path: string) =>
    ipcRenderer.invoke("showItemInFolder", path),
  getImageDataUrl: (imageUrl: string) =>
    ipcRenderer.invoke("getImageDataUrl", imageUrl),
  getProcessedImage: (
    imageUrl: string | null,
    options: { width: number; height: number; preserveAnimation?: boolean }
  ) => ipcRenderer.invoke("getProcessedImage", imageUrl, options),
  hydraApi: {
    get: (
      url: string,
      options?: {
        params?: unknown;
        needsAuth?: boolean;
        needsSubscription?: boolean;
        ifModifiedSince?: Date;
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "get",
        url,
        params: options?.params,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
          ifModifiedSince: options?.ifModifiedSince,
        },
      }),
    post: (
      url: string,
      options?: {
        data?: unknown;
        needsAuth?: boolean;
        needsSubscription?: boolean;
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "post",
        url,
        data: options?.data,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
        },
      }),
    postResponse: <T = unknown>(
      url: string,
      options?: {
        data?: unknown;
        needsAuth?: boolean;
        needsSubscription?: boolean;
        acceptedStatuses?: number[];
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "postResponse",
        url,
        data: options?.data,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
          acceptedStatuses: options?.acceptedStatuses,
        },
      }) as Promise<{ status: number; data: T }>,
    put: (
      url: string,
      options?: {
        data?: unknown;
        needsAuth?: boolean;
        needsSubscription?: boolean;
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "put",
        url,
        data: options?.data,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
        },
      }),
    patch: (
      url: string,
      options?: {
        data?: unknown;
        needsAuth?: boolean;
        needsSubscription?: boolean;
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "patch",
        url,
        data: options?.data,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
        },
      }),
    delete: (
      url: string,
      options?: {
        needsAuth?: boolean;
        needsSubscription?: boolean;
      }
    ) =>
      ipcRenderer.invoke("hydraApiCall", {
        method: "delete",
        url,
        options: {
          needsAuth: options?.needsAuth,
          needsSubscription: options?.needsSubscription,
        },
      }),
  },
  canInstallCommonRedist: () => ipcRenderer.invoke("canInstallCommonRedist"),
  installCommonRedist: () => ipcRenderer.invoke("installCommonRedist"),
  installHydraDeckyPlugin: () => ipcRenderer.invoke("installHydraDeckyPlugin"),
  getHydraDeckyPluginInfo: () => ipcRenderer.invoke("getHydraDeckyPluginInfo"),
  checkHomebrewFolderExists: () =>
    ipcRenderer.invoke("checkHomebrewFolderExists"),
  platform: process.platform,
  isWayland:
    process.platform === "linux" &&
    (process.env.XDG_SESSION_TYPE?.toLowerCase() === "wayland" ||
      Boolean(process.env.WAYLAND_DISPLAY)),

  /* Auto update */
  onAutoUpdaterEvent: (cb: (value: AppUpdaterEvent) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: AppUpdaterEvent
    ) => cb(value);

    ipcRenderer.on("autoUpdaterEvent", listener);

    return () => {
      ipcRenderer.removeListener("autoUpdaterEvent", listener);
    };
  },
  onCommonRedistProgress: (
    cb: (value: { log: string; complete: boolean }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: { log: string; complete: boolean }
    ) => cb(value);
    ipcRenderer.on("common-redist-progress", listener);
    return () => ipcRenderer.removeListener("common-redist-progress", listener);
  },
  onPreflightProgress: (
    cb: (value: { status: string; detail: string | null }) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: { status: string; detail: string | null }
    ) => cb(value);
    ipcRenderer.on("preflight-progress", listener);
    return () => ipcRenderer.removeListener("preflight-progress", listener);
  },
  onGameLauncherStatus: (cb: (value: GameLauncherStatusPayload) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: GameLauncherStatusPayload
    ) => cb(value);
    ipcRenderer.on("game-launcher-status", listener);
    return () => ipcRenderer.removeListener("game-launcher-status", listener);
  },
  getGameLauncherStatuses: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("getGameLauncherStatuses", shop, objectId),
  resetCommonRedistPreflight: () =>
    ipcRenderer.invoke("resetCommonRedistPreflight"),
  checkForUpdates: () => ipcRenderer.invoke("checkForUpdates"),
  restartAndInstallUpdate: () => ipcRenderer.invoke("restartAndInstallUpdate"),

  /* Profile */
  getMe: () => ipcRenderer.invoke("getMe"),
  updateProfile: (updateProfile: UpdateProfileRequest) =>
    ipcRenderer.invoke("updateProfile", updateProfile),
  getProfileImageMetadata: (imagePath: string) =>
    ipcRenderer.invoke("getProfileImageMetadata", imagePath),
  processProfileImage: (imagePath: string) =>
    ipcRenderer.invoke("processProfileImage", imagePath),
  cropProfileImage: (
    imagePath: string,
    params: {
      left: number;
      top: number;
      width: number;
      height: number;
      outputWidth: number;
      outputHeight: number;
      rotation?: number;
    }
  ) => ipcRenderer.invoke("cropProfileImage", imagePath, params),
  onSyncNotificationCount: (cb: (notification: NotificationSync) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      notification: NotificationSync
    ) => cb(notification);
    ipcRenderer.on("on-sync-notification-count", listener);
    return () =>
      ipcRenderer.removeListener("on-sync-notification-count", listener);
  },

  /* User */
  getComparedUnlockedAchievements: (
    objectId: string,
    shop: GameShop,
    userId: string
  ) =>
    ipcRenderer.invoke(
      "getComparedUnlockedAchievements",
      objectId,
      shop,
      userId
    ),
  getUnlockedAchievements: (objectId: string, shop: GameShop) =>
    ipcRenderer.invoke("getUnlockedAchievements", objectId, shop),
  deleteAchievementSouvenir: (payload: { souvenirId: string }) =>
    ipcRenderer.invoke("deleteAchievementSouvenir", payload),
  getRetroAchievementsAchievements: (
    objectId: string,
    shop: GameShop,
    raGameId: number
  ) =>
    ipcRenderer.invoke(
      "getRetroAchievementsAchievements",
      objectId,
      shop,
      raGameId
    ),
  resetRetroAchievementsAchievements: (pendingSouvenirsOnly = false) =>
    ipcRenderer.invoke(
      "resetRetroAchievementsAchievements",
      pendingSouvenirsOnly
    ),
  openRetroAchievementsConnectionWindow: () =>
    ipcRenderer.invoke("openRetroAchievementsConnectionWindow"),
  minimizeRetroAchievementsConnectionWindow: () =>
    ipcRenderer.invoke("minimizeRetroAchievementsConnectionWindow"),
  closeRetroAchievementsConnectionWindow: () =>
    ipcRenderer.invoke("closeRetroAchievementsConnectionWindow"),
  completeRetroAchievementsConnectionWindow: () =>
    ipcRenderer.invoke("completeRetroAchievementsConnectionWindow"),
  onRetroAchievementsConnected: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-retroachievements-connected", listener);
    return () =>
      ipcRenderer.removeListener("on-retroachievements-connected", listener);
  },
  startSteamOAuth: () => ipcRenderer.invoke("startSteamOAuth"),
  getSteamIntegrationStatus: () =>
    ipcRenderer.invoke("getSteamIntegrationStatus"),
  disconnectSteam: (deleteImportedData: boolean) =>
    ipcRenderer.invoke("disconnectSteam", deleteImportedData),
  startSteamSync: () => ipcRenderer.invoke("startSteamSync"),
  cancelSteamSync: () => ipcRenderer.invoke("cancelSteamSync"),
  getSteamSyncState: () => ipcRenderer.invoke("getSteamSyncState"),
  syncSteamGameOnGamePage: (steamAppId: string) =>
    ipcRenderer.invoke("syncSteamGameOnGamePage", steamAppId),
  onSteamSyncProgress: (cb: (state: SteamSyncState) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: SteamSyncState
    ) => cb(state);
    ipcRenderer.on("on-steam-sync-progress", listener);
    return () => ipcRenderer.removeListener("on-steam-sync-progress", listener);
  },
  onSteamSyncFinished: (cb: (payload: SteamSyncFinishedPayload) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: SteamSyncFinishedPayload
    ) => cb(payload);
    ipcRenderer.on("on-steam-sync-finished", listener);
    return () => ipcRenderer.removeListener("on-steam-sync-finished", listener);
  },

  /* Auth */
  onSteamConnected: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-steam-connected", listener);
    return () => ipcRenderer.removeListener("on-steam-connected", listener);
  },
  onSteamConnectError: (cb: (code: SteamConnectErrorCode) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      code: SteamConnectErrorCode
    ) => cb(code);
    ipcRenderer.on("on-steam-connect-error", listener);
    return () => ipcRenderer.removeListener("on-steam-connect-error", listener);
  },

  /* GOG */
  startGogOAuth: () => ipcRenderer.invoke("startGogOAuth"),
  getGogIntegrationStatus: () => ipcRenderer.invoke("getGogIntegrationStatus"),
  disconnectGog: (deleteImportedData: boolean) =>
    ipcRenderer.invoke("disconnectGog", deleteImportedData),
  startGogSync: () => ipcRenderer.invoke("startGogSync"),
  cancelGogSync: () => ipcRenderer.invoke("cancelGogSync"),
  getGogSyncState: () => ipcRenderer.invoke("getGogSyncState"),
  onGogSyncProgress: (cb: (state: GogSyncState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: GogSyncState) =>
      cb(state);
    ipcRenderer.on("on-gog-sync-progress", listener);
    return () => ipcRenderer.removeListener("on-gog-sync-progress", listener);
  },
  onGogSyncFinished: (cb: (payload: GogSyncFinishedPayload) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: GogSyncFinishedPayload
    ) => cb(payload);
    ipcRenderer.on("on-gog-sync-finished", listener);
    return () => ipcRenderer.removeListener("on-gog-sync-finished", listener);
  },
  onGogConnected: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-gog-connected", listener);
    return () => ipcRenderer.removeListener("on-gog-connected", listener);
  },
  onGogConnectError: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-gog-connect-error", listener);
    return () => ipcRenderer.removeListener("on-gog-connect-error", listener);
  },

  /* Epic */
  startEpicAuth: () => ipcRenderer.invoke("startEpicAuth"),
  getEpicConnection: () => ipcRenderer.invoke("getEpicConnection"),
  disconnectEpic: (deleteImportedData: boolean) =>
    ipcRenderer.invoke("disconnectEpic", deleteImportedData),
  startEpicSync: () => ipcRenderer.invoke("startEpicSync"),
  cancelEpicSync: () => ipcRenderer.invoke("cancelEpicSync"),
  getEpicSyncState: () => ipcRenderer.invoke("getEpicSyncState"),
  onEpicSyncProgress: (cb: (state: EpicSyncState) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: EpicSyncState
    ) => cb(state);
    ipcRenderer.on("on-epic-sync-progress", listener);
    return () => ipcRenderer.removeListener("on-epic-sync-progress", listener);
  },
  onEpicSyncFinished: (cb: (payload: EpicSyncFinishedPayload) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: EpicSyncFinishedPayload
    ) => cb(payload);
    ipcRenderer.on("on-epic-sync-finished", listener);
    return () => ipcRenderer.removeListener("on-epic-sync-finished", listener);
  },
  onEpicConnected: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-epic-connected", listener);
    return () => ipcRenderer.removeListener("on-epic-connected", listener);
  },
  onEpicConnectError: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-epic-connect-error", listener);
    return () => ipcRenderer.removeListener("on-epic-connect-error", listener);
  },

  /* Store prices and wishlist */
  getGamePrices: (objectIds: string[]) =>
    ipcRenderer.invoke("getGamePrices", objectIds),
  getFeaturedCategories: () => ipcRenderer.invoke("getFeaturedCategories"),
  searchSteamCatalogue: (
    payload: CatalogueSearchPayload & { take: number; skip: number }
  ) => ipcRenderer.invoke("searchSteamCatalogue", payload),
  getSteamCatalogueTags: (language: string) =>
    ipcRenderer.invoke("getSteamCatalogueTags", language),
  getSteamNews: (appId: string) => ipcRenderer.invoke("getSteamNews", appId),
  getPriceRegion: () => ipcRenderer.invoke("getPriceRegion"),
  getWishlist: () => ipcRenderer.invoke("getWishlist"),
  addToWishlist: (shop: GameShop, objectId: string, title?: string) =>
    ipcRenderer.invoke("addToWishlist", shop, objectId, title),
  removeFromWishlist: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("removeFromWishlist", shop, objectId),

  /* Notifications */
  publishNewRepacksNotification: (newRepacksCount: number) =>
    ipcRenderer.invoke("publishNewRepacksNotification", newRepacksCount),
  getLocalNotifications: () => ipcRenderer.invoke("getLocalNotifications"),
  getLocalNotificationsCount: () =>
    ipcRenderer.invoke("getLocalNotificationsCount"),
  markLocalNotificationRead: (id: string) =>
    ipcRenderer.invoke("markLocalNotificationRead", id),
  markLocalNotificationUnread: (id: string) =>
    ipcRenderer.invoke("markLocalNotificationUnread", id),
  markAllLocalNotificationsRead: () =>
    ipcRenderer.invoke("markAllLocalNotificationsRead"),
  deleteLocalNotification: (id: string) =>
    ipcRenderer.invoke("deleteLocalNotification", id),
  clearAllLocalNotifications: () =>
    ipcRenderer.invoke("clearAllLocalNotifications"),
  onLocalNotificationCreated: (cb: (notification: unknown) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      notification: unknown
    ) => cb(notification);
    ipcRenderer.on("on-local-notification-created", listener);
    return () =>
      ipcRenderer.removeListener("on-local-notification-created", listener);
  },
  onAchievementUnlocked: (
    cb: (
      position?: AchievementCustomNotificationPosition,
      achievements?: AchievementNotificationInfo[]
    ) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      position?: AchievementCustomNotificationPosition,
      achievements?: AchievementNotificationInfo[]
    ) => cb(position, achievements);
    ipcRenderer.on("on-achievement-unlocked", listener);
    return () =>
      ipcRenderer.removeListener("on-achievement-unlocked", listener);
  },
  onInAppAchievementUnlocked: (
    cb: (
      position: AchievementCustomNotificationPosition,
      achievements: AchievementNotificationInfo[]
    ) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      position: AchievementCustomNotificationPosition,
      achievements: AchievementNotificationInfo[]
    ) => cb(position, achievements);
    ipcRenderer.on("on-achievement-unlocked-in-app", listener);
    return () =>
      ipcRenderer.removeListener("on-achievement-unlocked-in-app", listener);
  },
  onPrepareAchievementNotification: (
    cb: (request: AchievementNotificationRequest) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      request: AchievementNotificationRequest
    ) => cb(request);
    ipcRenderer.on("prepare-achievement-notification", listener);
    return () =>
      ipcRenderer.removeListener("prepare-achievement-notification", listener);
  },
  onStartAchievementNotification: (cb: (requestId: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, requestId: string) =>
      cb(requestId);
    ipcRenderer.on("start-achievement-notification", listener);
    return () =>
      ipcRenderer.removeListener("start-achievement-notification", listener);
  },
  achievementNotificationHostReady: () =>
    ipcRenderer.invoke("achievementNotificationHostReady"),
  achievementNotificationContentReady: (requestId: string) =>
    ipcRenderer.invoke("achievementNotificationContentReady", requestId),
  achievementNotificationFinished: (requestId: string) =>
    ipcRenderer.invoke("achievementNotificationFinished", requestId),
  achievementNotificationFailed: (requestId?: string, reason?: string) =>
    ipcRenderer.invoke("achievementNotificationFailed", requestId, reason),
  updateAchievementCustomNotificationWindow: () =>
    ipcRenderer.invoke("updateAchievementCustomNotificationWindow"),
  showAchievementTestNotification: () =>
    ipcRenderer.invoke("showAchievementTestNotification"),

  /* Themes */
  addCustomTheme: (theme: Theme) => ipcRenderer.invoke("addCustomTheme", theme),
  getAllCustomThemes: () => ipcRenderer.invoke("getAllCustomThemes"),
  deleteAllCustomThemes: () => ipcRenderer.invoke("deleteAllCustomThemes"),
  deleteCustomTheme: (themeId: string) =>
    ipcRenderer.invoke("deleteCustomTheme", themeId),
  updateCustomTheme: (themeId: string, code: string) =>
    ipcRenderer.invoke("updateCustomTheme", themeId, code),
  getCustomThemeById: (themeId: string) =>
    ipcRenderer.invoke("getCustomThemeById", themeId),
  getActiveCustomTheme: () => ipcRenderer.invoke("getActiveCustomTheme"),
  toggleCustomTheme: (themeId: string, isActive: boolean) =>
    ipcRenderer.invoke("toggleCustomTheme", themeId, isActive),
  copyThemeAchievementSound: (themeId: string, sourcePath: string) =>
    ipcRenderer.invoke("copyThemeAchievementSound", themeId, sourcePath),
  removeThemeAchievementSound: (themeId: string) =>
    ipcRenderer.invoke("removeThemeAchievementSound", themeId),
  getThemeSoundPath: (themeId: string) =>
    ipcRenderer.invoke("getThemeSoundPath", themeId),
  getThemeSoundDataUrl: (themeId: string) =>
    ipcRenderer.invoke("getThemeSoundDataUrl", themeId),
  importThemeSoundFromStore: (
    themeId: string,
    themeName: string,
    storeUrl: string
  ) =>
    ipcRenderer.invoke(
      "importThemeSoundFromStore",
      themeId,
      themeName,
      storeUrl
    ),

  /* Editor */
  openEditorWindow: (themeId: string) =>
    ipcRenderer.invoke("openEditorWindow", themeId),
  onCustomThemeUpdated: (cb: () => void) => {
    const listener = (_event: Electron.IpcRendererEvent) => cb();
    ipcRenderer.on("on-custom-theme-updated", listener);
    return () =>
      ipcRenderer.removeListener("on-custom-theme-updated", listener);
  },
  onNewDownloadOptions: (
    cb: (gamesWithNewOptions: { gameId: string; count: number }[]) => void
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      gamesWithNewOptions: { gameId: string; count: number }[]
    ) => cb(gamesWithNewOptions);
    ipcRenderer.on("on-new-download-options", listener);
    return () =>
      ipcRenderer.removeListener("on-new-download-options", listener);
  },
  closeEditorWindow: (themeId?: string) =>
    ipcRenderer.invoke("closeEditorWindow", themeId),

  /* Main Window Controls */
  minimizeMainWindow: () => ipcRenderer.invoke("minimizeMainWindow"),
  toggleMaximizeMainWindow: () =>
    ipcRenderer.invoke("toggleMaximizeMainWindow"),
  closeMainWindow: () => ipcRenderer.invoke("closeMainWindow"),
  isMainWindowMaximized: () =>
    ipcRenderer.invoke("isMainWindowMaximized") as Promise<boolean>,
  onWindowMaximizeChange: (cb: (isMaximized: boolean) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      isMaximized: boolean
    ) => cb(isMaximized);
    ipcRenderer.on("on-window-maximize-change", listener);
    return () =>
      ipcRenderer.removeListener("on-window-maximize-change", listener);
  },

  /* Big Picture */
  openBigPictureWindow: () => ipcRenderer.invoke("openBigPictureWindow"),
  executeSystemPowerAction: (action: SystemPowerAction) =>
    ipcRenderer.invoke("executeSystemPowerAction", action),

  /* Friends */
  onProfileUpdated: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on("on-profile-updated", listener);
    return () => ipcRenderer.removeListener("on-profile-updated", listener);
  },
  onNavigate: (cb: (path: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, path: string) =>
      cb(path);
    ipcRenderer.on("on-navigate", listener);
    return () => ipcRenderer.removeListener("on-navigate", listener);
  },

  /* Game Launcher Window */
  showGameLauncherWindow: () => ipcRenderer.invoke("showGameLauncherWindow"),
  closeGameLauncherWindow: () => ipcRenderer.invoke("closeGameLauncherWindow"),
  openMainWindow: (path?: string) => ipcRenderer.invoke("openMainWindow", path),
  isMainWindowOpen: () => ipcRenderer.invoke("isMainWindowOpen"),

  /* LevelDB Generic CRUD */
  leveldb: {
    get: (
      key: string,
      sublevelName?: string | null,
      valueEncoding?: "json" | "utf8"
    ) => ipcRenderer.invoke("leveldbGet", key, sublevelName, valueEncoding),
    put: (
      key: string,
      value: unknown,
      sublevelName?: string | null,
      valueEncoding?: "json" | "utf8"
    ) =>
      ipcRenderer.invoke("leveldbPut", key, value, sublevelName, valueEncoding),
    del: (key: string, sublevelName?: string | null) =>
      ipcRenderer.invoke("leveldbDel", key, sublevelName),
    clear: (sublevelName: string) =>
      ipcRenderer.invoke("leveldbClear", sublevelName),
    values: (sublevelName: string) =>
      ipcRenderer.invoke("leveldbValues", sublevelName),
    iterator: (sublevelName: string) =>
      ipcRenderer.invoke("leveldbIterator", sublevelName),
  },

  //UPDATEDD
  pauseGameTransfer: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("pauseGameTransfer", shop, objectId),
  resumeGameTransfer: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("resumeGameTransfer", shop, objectId),
  cancelGameTransfer: (shop: GameShop, objectId: string) =>
    ipcRenderer.invoke("cancelGameTransfer", shop, objectId),

  // Add these to the electron object in contextBridge.exposeInMainWorld
  on: (channel: string, listener: (...args: any[]) => void) => {
    ipcRenderer.on(channel, listener);
  },
  off: (channel: string, listener: (...args: any[]) => void) => {
    ipcRenderer.off(channel, listener);
  },
  getAvailableDrives: () => ipcRenderer.invoke("getAvailableDrives"),
  transferGameFiles: (shop: GameShop, objectId: string, destParent: string) =>
    ipcRenderer.invoke("transferGameFiles", shop, objectId, destParent),
});

const reportNetworkStatus = (online: boolean, switched = false) => {
  ipcRenderer.invoke("updateNetworkStatus", { online, switched }).catch(() => {
    return undefined;
  });
};

if (globalThis.window !== undefined) {
  globalThis.addEventListener("online", () => reportNetworkStatus(true, true));
  globalThis.addEventListener("offline", () => reportNetworkStatus(false));

  const connection = (
    navigator as Navigator & {
      connection?: {
        addEventListener?: (type: string, listener: () => void) => void;
      };
    }
  ).connection;

  connection?.addEventListener?.("change", () =>
    reportNetworkStatus(navigator.onLine, true)
  );
}
