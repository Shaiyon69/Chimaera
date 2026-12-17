import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  AlertIcon,
  ClockIcon,
  TrophyIcon,
  ToolsIcon,
  TriangleRightIcon,
  XIcon,
} from "@primer/octicons-react";
import cn from "classnames";
import { tintFor } from "@renderer/pages/library/library-game-row";
import chimaeraIcon from "@renderer/assets/icons/chimaera.png";
import { MAX_MINUTES_TO_SHOW_IN_PLAYTIME } from "@renderer/constants";
import { darkenColor } from "@renderer/helpers";
import { logger } from "@renderer/logger";
import { getDisplayedPlayTimeInMilliseconds } from "@shared";
import { average } from "color.js";
import type {
  Game,
  GameLauncherStatus,
  GameLauncherStatusPayload,
  GameShop,
  ShopAssets,
} from "@types";
import {
  canGameLauncherAutoClose,
  createLauncherStatusReplay,
  getGameLauncherActions,
  getGameLauncherAutoCloseDelay,
  type CompatibilityLayerStatus,
} from "./game-launcher-state";
import "./game-launcher.scss";

type PreflightStatus =
  | "idle"
  | "checking"
  | "downloading"
  | "installing"
  | "complete"
  | "error";

type AchievementsExportStatus = GameLauncherStatus | "idle";

export default function GameLauncher() {
  const { t } = useTranslation("game_launcher");
  const [searchParams] = useSearchParams();

  const shop = searchParams.get("shop") as GameShop;
  const objectId = searchParams.get("objectId");

  const [game, setGame] = useState<Game | null>(null);
  const [gameAssets, setGameAssets] = useState<ShopAssets | null>(null);
  const [coverImage, setCoverImage] = useState("");
  const [imageResolved, setImageResolved] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [colorExtracted, setColorExtracted] = useState(false);
  const [windowShown, setWindowShown] = useState(false);
  const [isMainWindowOpen, setIsMainWindowOpen] = useState(false);
  const [preflightStatus, setPreflightStatus] =
    useState<PreflightStatus>("idle");
  const [preflightDetail, setPreflightDetail] = useState<string | null>(null);
  const [preflightStarted, setPreflightStarted] = useState(false);
  const [achievementsExportStatus, setAchievementsExportStatus] =
    useState<AchievementsExportStatus>("idle");
  const [achievementsExportDetail, setAchievementsExportDetail] = useState<
    string | null
  >(null);
  const [protonVersion, setProtonVersion] = useState<string | null>(null);
  const [compatibilityLayerStatus, setCompatibilityLayerStatus] =
    useState<CompatibilityLayerStatus>("idle");
  const [compatibilityLayerDetail, setCompatibilityLayerDetail] = useState<
    string | null
  >(null);
  const [gameStarted, setGameStarted] = useState(false);

  const formatPlayTime = useCallback(
    (playTimeInMilliseconds = 0) => {
      const minutes = playTimeInMilliseconds / 60000;

      if (minutes < MAX_MINUTES_TO_SHOW_IN_PLAYTIME) {
        return t("amount_minutes_short", { amount: minutes.toFixed(0) });
      }

      const hours = minutes / 60;
      return t("amount_hours_short", { amount: hours.toFixed(1) });
    },
    [t]
  );

  useEffect(() => {
    if (shop && objectId) {
      window.electron.getGameByObjectId(shop, objectId).then((gameData) => {
        setGame(gameData);
      });

      window.electron.getGameAssets(objectId, shop).then((assets) => {
        setGameAssets(assets);
      });
    }

    window.electron.isMainWindowOpen().then((isOpen) => {
      setIsMainWindowOpen(isOpen);
    });
  }, [shop, objectId]);

  useEffect(() => {
    if (!window.electron.onPreflightProgress) {
      return;
    }

    const unsubscribe = window.electron.onPreflightProgress(
      ({ status, detail }) => {
        setPreflightStarted(true);
        setPreflightStatus(status as PreflightStatus);
        setPreflightDetail(detail);
      }
    );

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!window.electron.onGameLauncherStatus || !shop || !objectId) {
      return;
    }

    const statusReplay = createLauncherStatusReplay(`${shop}:${objectId}`);

    const applyStatus = ({ status, detail }: GameLauncherStatusPayload) => {
      if (status === "preparing_compatibility_layer") {
        setCompatibilityLayerStatus("preparing");
        setCompatibilityLayerDetail(detail);
        return;
      }

      if (status === "compatibility_layer_ready") {
        setCompatibilityLayerStatus("idle");
        setCompatibilityLayerDetail(null);
        return;
      }

      if (status === "game_started") {
        setCompatibilityLayerStatus("idle");
        setCompatibilityLayerDetail(null);
        setGameStarted(true);
        return;
      }

      if (status === "compatibility_layer_failed") {
        setCompatibilityLayerStatus("failed");
        setCompatibilityLayerDetail(detail);
        return;
      }

      setAchievementsExportStatus(status);
      setAchievementsExportDetail(detail);
    };

    const unsubscribe = window.electron.onGameLauncherStatus((payload) => {
      if (statusReplay.acceptLiveStatus(payload)) applyStatus(payload);
    });

    window.electron
      .getGameLauncherStatuses(shop, objectId)
      .then((statuses) => {
        statusReplay.selectCachedStatuses(statuses).forEach(applyStatus);
      })
      .catch(() => undefined);

    return () => unsubscribe();
  }, [shop, objectId]);

  // Auto-close timer - only starts after preflight completes
  // Preflight is "done" when: it completed/errored, OR it never started (non-Windows or no preflight needed)
  const isPreflightDone =
    preflightStatus === "complete" || preflightStatus === "error";

  // If preflight hasn't started after 3 seconds, assume it's not running (e.g., non-Windows)
  const [preflightTimeout, setPreflightTimeout] = useState(false);

  useEffect(() => {
    if (preflightStarted) return;

    const timer = setTimeout(() => {
      setPreflightTimeout(true);
    }, 3000);

    return () => clearTimeout(timer);
  }, [preflightStarted]);

  const isGeneratingAchievements =
    achievementsExportStatus === "generating_achievements";

  const canAutoClose = canGameLauncherAutoClose({
    preflightFinished:
      isPreflightDone || (!preflightStarted && preflightTimeout),
    isGeneratingAchievements,
    compatibilityLayerStatus,
  });

  useEffect(() => {
    // Don't start timer until window is shown AND preflight is done
    if (!windowShown || !canAutoClose) return;

    const timer = setTimeout(() => {
      void window.electron.closeGameLauncherWindow();
    }, getGameLauncherAutoCloseDelay(gameStarted));

    return () => clearTimeout(timer);
  }, [windowShown, canAutoClose, gameStarted]);

  const handleOpenHydra = () => {
    void window.electron.openMainWindow();
    void window.electron.closeGameLauncherWindow();
  };

  const handleClose = () => {
    void window.electron.closeGameLauncherWindow();
  };

  const normalizeImageUrl = (url?: string | null) =>
    url?.replaceAll("\\", "/").trim() || "";

  const fallbackSteamCoverImage =
    shop === "steam" && objectId
      ? `https://shared.steamstatic.com/store_item_assets/steam/apps/${objectId}/library_600x900_2x.jpg`
      : "";

  // Resolve the cover from the artwork the launcher already has for custom/
  // non-Steam games (whose assets live on the Game object, not ShopAssets).
  // The guessed Steam capsule URL comes last, since it 404s for games without
  // a capsule and would otherwise shadow the real assets below it.
  const coverImageSource =
    normalizeImageUrl(game?.customCoverImageUrl) ||
    normalizeImageUrl(gameAssets?.coverImageUrl) ||
    normalizeImageUrl(gameAssets?.libraryImageUrl) ||
    normalizeImageUrl(game?.customIconUrl) ||
    normalizeImageUrl(game?.iconUrl ?? gameAssets?.iconUrl) ||
    fallbackSteamCoverImage;
  const gameTitle = game?.title ?? gameAssets?.title ?? "";
  const playTime = game ? getDisplayedPlayTimeInMilliseconds(game) : 0;
  const achievementCount = game?.achievementCount ?? 0;
  const unlockedAchievements = game?.unlockedAchievementCount ?? 0;
  const isWindowsExecutable =
    game?.executablePath?.toLowerCase().endsWith(".exe") ?? false;

  const extractAccentColor = useCallback(async (imageUrl: string) => {
    try {
      const color = await average(imageUrl, { amount: 1, format: "hex" });
      const colorString = typeof color === "string" ? color : color.toString();
      setAccentColor(colorString);
    } catch (error) {
      logger.error("Failed to extract accent color:", error);
    } finally {
      setColorExtracted(true);
    }
  }, []);

  const getStatusMessage = useCallback(() => {
    switch (preflightStatus) {
      case "checking":
        return t("preflight_checking");
      case "downloading":
        return t("preflight_downloading");
      case "installing":
        return preflightDetail
          ? t("preflight_installing_detail", { detail: preflightDetail })
          : t("preflight_installing");
      default:
        break;
    }

    if (compatibilityLayerStatus === "failed") {
      return t("compatibility_layer_failed");
    }

    if (compatibilityLayerStatus === "preparing") {
      return compatibilityLayerDetail
        ? t("preparing_compatibility_layer_detail", {
            detail: compatibilityLayerDetail,
          })
        : t("preparing_compatibility_layer");
    }

    switch (achievementsExportStatus) {
      case "generating_achievements":
        return t("generating_achievements");
      case "downloading_achievement_icons":
        return achievementsExportDetail
          ? t("downloading_achievement_icons_detail", {
              detail: achievementsExportDetail,
            })
          : t("downloading_achievement_icons");
      default:
        return t("launching_base");
    }
  }, [
    preflightStatus,
    preflightDetail,
    compatibilityLayerStatus,
    compatibilityLayerDetail,
    achievementsExportStatus,
    achievementsExportDetail,
    t,
  ]);

  const isCompatibilityLayerFailed = compatibilityLayerStatus === "failed";
  const launcherActions = getGameLauncherActions({
    isMainWindowOpen,
    compatibilityLayerStatus,
  });

  useEffect(() => {
    let cancelled = false;

    setImageError(false);
    setImageLoaded(false);
    setColorExtracted(false);
    setAccentColor(null);
    setImageResolved(false);

    if (!coverImageSource) {
      setCoverImage("");
      setColorExtracted(true);
      setImageResolved(true);
      return;
    }

    if (
      !coverImageSource.startsWith("http://") &&
      !coverImageSource.startsWith("https://")
    ) {
      setCoverImage(coverImageSource);
      setImageResolved(true);
      return;
    }

    window.electron.getImageDataUrl(coverImageSource).then((proxiedImage) => {
      if (cancelled) return;

      if (!proxiedImage) {
        setImageError(true);
        setCoverImage("");
        setColorExtracted(true);
      } else {
        setCoverImage(proxiedImage);
      }

      setImageResolved(true);
    });

    return () => {
      cancelled = true;
    };
  }, [coverImageSource]);

  useEffect(() => {
    if (coverImage && !colorExtracted) {
      extractAccentColor(coverImage);
    }
  }, [coverImage, colorExtracted, extractAccentColor]);

  useEffect(() => {
    let cancelled = false;

    if (
      window.electron.platform !== "linux" ||
      !shop ||
      !objectId ||
      !isWindowsExecutable
    ) {
      setProtonVersion(null);
      return;
    }

    window.electron
      .getGameLaunchProtonVersion(shop, objectId)
      .then((version) => {
        if (cancelled) return;

        setProtonVersion(version);
      });

    return () => {
      cancelled = true;
    };
  }, [isWindowsExecutable, objectId, shop]);

  // Treat a cover that failed to decode as ready so the window still shows and
  // can auto-close — otherwise isReady would stay false forever on a broken
  // local cover and leave a hidden, never-closing launcher window.
  const isReady =
    imageResolved &&
    (coverImage && !imageError ? imageLoaded : true) &&
    colorExtracted;

  useEffect(() => {
    if (windowShown) return;

    if (isReady) {
      window.electron.showGameLauncherWindow();
      setWindowShown(true);
    }
  }, [isReady, windowShown]);

  const backgroundStyle = accentColor
    ? {
        background: `linear-gradient(120deg, ${darkenColor(accentColor, 0.55)} 0%, #1b1c1f 75%)`,
      }
    : undefined;

  const statusMessage = getStatusMessage();
  const [tintBg, tintText] = tintFor(gameTitle || "?");
  const showCover = Boolean(coverImage) && !imageError;

  return (
    <div className="game-launcher" style={backgroundStyle}>
      <img className="game-launcher__brand" src={chimaeraIcon} alt="" />

      <div className="game-launcher__head">
        <span
          className="game-launcher__badge"
          style={{ background: tintBg, color: tintText }}
          aria-hidden="true"
        >
          {showCover ? (
            <img
              src={coverImage}
              alt=""
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageError(true)}
            />
          ) : (
            gameTitle.charAt(0).toUpperCase()
          )}
        </span>

        <div className="game-launcher__heading">
          <h1 className="game-launcher__title">{gameTitle}</h1>
          <p
            className={cn("game-launcher__state", {
              "game-launcher__state--error": isCompatibilityLayerFailed,
            })}
          >
            {isCompatibilityLayerFailed ? (
              <AlertIcon size={14} />
            ) : (
              <TriangleRightIcon size={16} />
            )}
            {isCompatibilityLayerFailed
              ? t("launch_failed")
              : t(gameStarted ? "game_running" : "launching_base")}
          </p>
        </div>
      </div>

      <div className="game-launcher__body">
        {statusMessage !== t("launching_base") && (
          <p
            className={cn("game-launcher__step", {
              "game-launcher__step--error": isCompatibilityLayerFailed,
            })}
          >
            <span className="game-launcher__step-dot" aria-hidden="true" />
            <span>
              {statusMessage}
              {!isCompatibilityLayerFailed && (
                <span className="game-launcher__dots" />
              )}
            </span>
          </p>
        )}

        {isCompatibilityLayerFailed && compatibilityLayerDetail && (
          <p
            className="game-launcher__status-detail"
            title={compatibilityLayerDetail}
          >
            {compatibilityLayerDetail}
          </p>
        )}

        {!isCompatibilityLayerFailed && (
          <div className="game-launcher__progress" aria-hidden="true">
            <span className="game-launcher__wave" />
          </div>
        )}

        {(playTime > 0 || achievementCount > 0 || protonVersion) && (
          <div className="game-launcher__stats">
            {playTime > 0 && (
              <span className="game-launcher__stat">
                <ClockIcon size={14} />
                {formatPlayTime(playTime)}
              </span>
            )}

            {achievementCount > 0 && (
              <span className="game-launcher__stat">
                <TrophyIcon size={14} />
                {unlockedAchievements}/{achievementCount}
              </span>
            )}

            {protonVersion && (
              <span className="game-launcher__stat">
                <ToolsIcon size={14} />
                {protonVersion}
              </span>
            )}
          </div>
        )}
      </div>

      {(launcherActions.showOpenHydra || launcherActions.showClose) && (
        <div className="game-launcher__actions">
          {launcherActions.showOpenHydra && (
            <button
              type="button"
              className="game-launcher__link"
              onClick={handleOpenHydra}
            >
              {t("open_hydra")}
            </button>
          )}

          {launcherActions.showClose && (
            <button
              type="button"
              className="game-launcher__button"
              onClick={handleClose}
            >
              <XIcon size={16} />
              {t("close")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
