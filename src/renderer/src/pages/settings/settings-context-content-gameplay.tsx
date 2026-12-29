import { isAndroidApp } from "@renderer/device";
import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Button,
  CheckboxField,
  ConfirmationModal,
  SelectField,
  TextField,
} from "@renderer/components";
import { settingsContext } from "@renderer/context";
import { useAppSelector } from "@renderer/hooks";
import {
  FileDirectoryIcon,
  HistoryIcon,
  ImageIcon,
} from "@primer/octicons-react";
import { useLocation, useNavigate } from "react-router-dom";
import { isAchievementSouvenirsEnabled } from "@shared";
import type { UserPreferences } from "@types";

import "./settings-behavior.scss";

// Same default as src-tauri/src/hotkey.rs.
const DEFAULT_SCREENSHOT_HOTKEY = "Ctrl+F2";
const SCREENSHOT_HOTKEYS = [
  DEFAULT_SCREENSHOT_HOTKEY,
  "Ctrl+Shift+S",
  "Ctrl+Alt+P",
];
const DEFAULT_OVERLAY_HOTKEY = "Ctrl+F1";
const OVERLAY_HOTKEYS = [DEFAULT_OVERLAY_HOTKEY, "Ctrl+Shift+O", "Ctrl+Alt+O"];

const buildForm = (preferences: UserPreferences | null) => ({
  autoplayGameTrailers: preferences?.autoplayGameTrailers ?? true,
  disableNsfwAlert: preferences?.disableNsfwAlert ?? false,
  showHiddenAchievementsDescription:
    preferences?.showHiddenAchievementsDescription ?? false,
  enableSteamAchievements: preferences?.enableSteamAchievements ?? true,
  enableAchievementSouvenirs: isAchievementSouvenirsEnabled(
    preferences?.enableAchievementSouvenirs,
    window.electron.platform
  ),
  enableNewDownloadOptionsBadges:
    preferences?.enableNewDownloadOptionsBadges ?? true,
  hideClassicsBookmark: preferences?.hideClassicsBookmark ?? false,
  classicsUseHeroLayout: preferences?.classicsUseHeroLayout ?? false,
  hideLibraryGameBadges: preferences?.hideLibraryGameBadges ?? false,
  hideLibraryReadySizeBadges: preferences?.hideLibraryReadySizeBadges ?? false,
  hideLibraryClassicsBadges: preferences?.hideLibraryClassicsBadges ?? false,
  hideSteamLibraryBadges: preferences?.hideSteamLibraryBadges ?? false,
  hideLibraryAchievementProgress:
    preferences?.hideLibraryAchievementProgress ?? false,
  autoplayAnimatedArtwork: preferences?.autoplayAnimatedArtwork ?? false,
  persistFiltersAndSorting: preferences?.persistFiltersAndSorting ?? false,
  screenshotHotkey: preferences?.screenshotHotkey ?? DEFAULT_SCREENSHOT_HOTKEY,
  overlayHotkey: preferences?.overlayHotkey ?? DEFAULT_OVERLAY_HOTKEY,
  overlayHud: preferences?.overlayHud ?? true,
});

// Off by default on Linux, so the switch is needed there; other systems keep it hidden for now.
const SHOW_SOUVENIR_SETTING = window.electron.platform === "linux";

export function SettingsContextContentGameplay() {
  const { t } = useTranslation("settings");
  const { updateUserPreferences } = useContext(settingsContext);
  const { hash } = useLocation();
  const navigate = useNavigate();

  const userPreferences = useAppSelector(
    (state) => state.userPreferences.value
  );

  const [form, setForm] = useState(() => buildForm(userPreferences));
  const [showWaylandSouvenirsWarning, setShowWaylandSouvenirsWarning] =
    useState(false);
  const [screenshotsPath, setScreenshotsPath] = useState("");
  const [screenshotCommand, setScreenshotCommand] = useState("");
  const [overlayCommand, setOverlayCommand] = useState("");

  useEffect(() => {
    void window.electron.getScreenshotsPath().then(setScreenshotsPath);
    void window.electron.getScreenshotCommand().then(setScreenshotCommand);
    void window.electron.getOverlayCommand().then(setOverlayCommand);
  }, []);

  useEffect(() => {
    if (!userPreferences) return;

    setForm(buildForm(userPreferences));
  }, [userPreferences]);

  useEffect(() => {
    if (hash !== "#achievement-souvenirs") return;

    const frameId = window.requestAnimationFrame(() => {
      const souvenirToggle = document.getElementById("achievement-souvenirs");
      souvenirToggle?.scrollIntoView({ block: "center" });
      souvenirToggle?.focus();
    });

    return () => window.cancelAnimationFrame(frameId);
  }, [hash]);

  const handleChange = (values: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...values }));
    updateUserPreferences(values);
  };

  const handleAchievementSouvenirsChange = () => {
    if (form.enableAchievementSouvenirs) {
      handleChange({ enableAchievementSouvenirs: false });
      return;
    }

    if (window.electron.isWayland) {
      setShowWaylandSouvenirsWarning(true);
      return;
    }

    handleChange({ enableAchievementSouvenirs: true });
  };

  const handleWaylandSouvenirsConfirm = () => {
    setShowWaylandSouvenirsWarning(false);
    handleChange({ enableAchievementSouvenirs: true });
  };

  const handleChooseScreenshotsPath = async () => {
    const { canceled, filePaths } = await window.electron.showOpenDialog({
      defaultPath: screenshotsPath || undefined,
      properties: ["openDirectory"],
    });
    const selectedPath = filePaths[0];

    if (canceled || !selectedPath) return;

    setScreenshotsPath(selectedPath);
    await updateUserPreferences({
      achievementScreenshotsPath: selectedPath,
    });
  };

  const handleOpenScreenshotsPath = async () => {
    const currentPath =
      screenshotsPath || (await window.electron.getScreenshotsPath());
    await window.electron.openFolder(currentPath);
  };

  const handleResetScreenshotsPath = async () => {
    await updateUserPreferences({ achievementScreenshotsPath: undefined });
    setScreenshotsPath(await window.electron.getScreenshotsPath());
  };

  const hasCustomScreenshotsPath = Boolean(
    userPreferences?.achievementScreenshotsPath
  );

  return (
    <div className="settings-context-panel">
      <div className="settings-context-panel__group">
        <h3>{t("content_preferences")}</h3>

        <CheckboxField
          label={t("autoplay_trailers_on_game_page")}
          checked={form.autoplayGameTrailers}
          onChange={() =>
            handleChange({
              autoplayGameTrailers: !form.autoplayGameTrailers,
            })
          }
        />

        <CheckboxField
          label={t("disable_nsfw_alert")}
          checked={form.disableNsfwAlert}
          onChange={() =>
            handleChange({ disableNsfwAlert: !form.disableNsfwAlert })
          }
        />

        <CheckboxField
          label={t("show_hidden_achievement_description")}
          checked={form.showHiddenAchievementsDescription}
          onChange={() =>
            handleChange({
              showHiddenAchievementsDescription:
                !form.showHiddenAchievementsDescription,
            })
          }
        />

        <CheckboxField
          label={t("enable_new_download_options_badges")}
          checked={form.enableNewDownloadOptionsBadges}
          onChange={() =>
            handleChange({
              enableNewDownloadOptionsBadges:
                !form.enableNewDownloadOptionsBadges,
            })
          }
        />

        <CheckboxField
          label={t("persist_filters_and_sorting")}
          checked={form.persistFiltersAndSorting}
          onChange={() =>
            handleChange({
              persistFiltersAndSorting: !form.persistFiltersAndSorting,
            })
          }
        />
      </div>

      {/* Steam files, souvenirs and screenshots come from PC games. */}
      {!isAndroidApp && (
        <div className="settings-context-panel__group">
          <h3>{t("gameplay_metadata")}</h3>

          <CheckboxField
            label={t("enable_steam_achievements")}
            checked={form.enableSteamAchievements}
            onChange={() =>
              handleChange({
                enableSteamAchievements: !form.enableSteamAchievements,
              })
            }
          />

          {SHOW_SOUVENIR_SETTING && (
            <CheckboxField
              id="achievement-souvenirs"
              label={t("enable_achievement_souvenirs")}
              checked={form.enableAchievementSouvenirs}
              onChange={handleAchievementSouvenirsChange}
            />
          )}

          <div className="settings-behavior__screenshots-directory">
            <TextField
              label={t("screenshots_directory")}
              value={screenshotsPath}
              readOnly
              disabled
              rightContent={
                <>
                  <Button theme="outline" onClick={handleChooseScreenshotsPath}>
                    <FileDirectoryIcon size={14} />
                    {t("change_screenshots_directory")}
                  </Button>
                  {hasCustomScreenshotsPath && (
                    <Button
                      className="settings-behavior__reset-screenshots-button"
                      theme="outline"
                      tooltip={t("reset_screenshots_directory")}
                      aria-label={t("reset_screenshots_directory")}
                      onClick={handleResetScreenshotsPath}
                    >
                      <HistoryIcon size={14} />
                    </Button>
                  )}
                </>
              }
            />

            <div className="settings-behavior__screenshots-actions">
              <Button theme="outline" onClick={() => navigate("/screenshots")}>
                <ImageIcon size={14} />
                {t("view_screenshots")}
              </Button>
              <Button theme="outline" onClick={handleOpenScreenshotsPath}>
                <FileDirectoryIcon size={14} />
                {t("open_screenshots_directory")}
              </Button>
            </div>

            {window.electron.platform === "win32" ? (
              <>
                <SelectField
                  label={t("screenshot_hotkey")}
                  value={form.screenshotHotkey}
                  onChange={(event) =>
                    handleChange({ screenshotHotkey: event.target.value })
                  }
                  options={[
                    ...SCREENSHOT_HOTKEYS.map((hotkey) => ({
                      key: hotkey,
                      value: hotkey,
                      label: hotkey,
                    })),
                    {
                      key: "off",
                      value: "",
                      label: t("screenshot_hotkey_off"),
                    },
                  ]}
                />
                <p>{t("screenshot_hotkey_hint")}</p>
              </>
            ) : (
              <p>
                {t("screenshot_command_hint")}{" "}
                <code className="settings-behavior__screenshot-command">
                  {screenshotCommand}
                </code>
              </p>
            )}

            {window.electron.platform === "win32" ? (
              <>
                <SelectField
                  label={t("overlay_hotkey")}
                  value={form.overlayHotkey}
                  onChange={(event) =>
                    handleChange({ overlayHotkey: event.target.value })
                  }
                  options={[
                    ...OVERLAY_HOTKEYS.map((hotkey) => ({
                      key: hotkey,
                      value: hotkey,
                      label: hotkey,
                    })),
                    {
                      key: "off",
                      value: "",
                      label: t("screenshot_hotkey_off"),
                    },
                  ]}
                />
                <p>{t("overlay_hotkey_hint")}</p>
              </>
            ) : (
              <p>
                {t("overlay_command_hint")}{" "}
                <code className="settings-behavior__screenshot-command">
                  {overlayCommand}
                </code>
              </p>
            )}

            <CheckboxField
              label={t("overlay_hud")}
              checked={form.overlayHud}
              onChange={() => handleChange({ overlayHud: !form.overlayHud })}
            />
          </div>
        </div>
      )}

      <div className="settings-context-panel__group">
        <h3>{t("library_appearance")}</h3>

        <CheckboxField
          label={t("hide_library_game_badges")}
          checked={form.hideLibraryGameBadges}
          onChange={() =>
            handleChange({
              hideLibraryGameBadges: !form.hideLibraryGameBadges,
            })
          }
        />

        <CheckboxField
          label={t("hide_library_ready_size_badges")}
          checked={form.hideLibraryReadySizeBadges}
          onChange={() =>
            handleChange({
              hideLibraryReadySizeBadges: !form.hideLibraryReadySizeBadges,
            })
          }
        />

        <CheckboxField
          label={t("hide_library_classics_badges")}
          checked={form.hideLibraryClassicsBadges}
          onChange={() =>
            handleChange({
              hideLibraryClassicsBadges: !form.hideLibraryClassicsBadges,
            })
          }
        />

        <CheckboxField
          label={t("hide_library_steam_badges")}
          checked={form.hideSteamLibraryBadges}
          onChange={() =>
            handleChange({
              hideSteamLibraryBadges: !form.hideSteamLibraryBadges,
            })
          }
        />

        <CheckboxField
          label={t("hide_library_achievement_progress")}
          checked={form.hideLibraryAchievementProgress}
          onChange={() =>
            handleChange({
              hideLibraryAchievementProgress:
                !form.hideLibraryAchievementProgress,
            })
          }
        />

        <CheckboxField
          label={t("autoplay_animated_artwork")}
          checked={form.autoplayAnimatedArtwork}
          onChange={() =>
            handleChange({
              autoplayAnimatedArtwork: !form.autoplayAnimatedArtwork,
            })
          }
        />
      </div>

      {/* A phone runs no emulators, so it has no classics. */}
      {!isAndroidApp && (
        <div className="settings-context-panel__group">
          <h3>{t("classics_appearance")}</h3>

          <CheckboxField
            label={t("hide_classics_bookmark")}
            checked={form.hideClassicsBookmark}
            onChange={() =>
              handleChange({
                hideClassicsBookmark: !form.hideClassicsBookmark,
              })
            }
          />

          <CheckboxField
            label={t("classics_use_hero_layout")}
            checked={form.classicsUseHeroLayout}
            onChange={() =>
              handleChange({
                classicsUseHeroLayout: !form.classicsUseHeroLayout,
              })
            }
          />
        </div>
      )}
      <ConfirmationModal
        visible={showWaylandSouvenirsWarning}
        title={t("wayland_souvenirs_warning_title")}
        descriptionText={t("wayland_souvenirs_warning_description")}
        cancelButtonLabel={t("wayland_souvenirs_warning_cancel")}
        confirmButtonLabel={t("wayland_souvenirs_warning_confirm")}
        clickOutsideToClose={false}
        onConfirm={handleWaylandSouvenirsConfirm}
        onClose={() => setShowWaylandSouvenirsWarning(false)}
      />
    </div>
  );
}
