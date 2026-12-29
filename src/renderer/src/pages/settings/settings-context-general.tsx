import { useContext, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { changeLanguage } from "i18next";
import { orderBy } from "lodash-es";

import {
  Button,
  CheckboxField,
  SelectField,
  TextField,
} from "@renderer/components";
import type { DownloadDirectoryPreference, UserPreferences } from "@types";
import { settingsContext } from "@renderer/context";
import { useAppSelector } from "@renderer/hooks";
import { isAndroidApp } from "@renderer/device";
import { usePriceRegion } from "@renderer/hooks/use-price-region";
import { currencyOptions } from "@renderer/components/currency-select/currency-options";
import { languageNames } from "@locales";
import {
  prepareDefaultDownloadPathSync,
  replaceSavedDownloadDirectoryAndSetDefault,
} from "@shared";
import { DownloadDirectoryReplacementModal } from "./download-directory-replacement-modal";

interface LanguageOption {
  option: string;
  nativeName: string;
}

const LANGUAGE_OPTIONS: LanguageOption[] = orderBy(
  Object.entries(languageNames).map(([language, nativeName]) => ({
    nativeName,
    option: language,
  })),
  ["nativeName"],
  "asc"
);

interface DownloadDirectoryReplacementState {
  nextPath: string;
  replaceableDirectories: DownloadDirectoryPreference[];
  selectedReplacementPath: string;
}

const resolveLanguage = (language: string | undefined) => {
  const languageKeys = Object.keys(languageNames);

  return (
    languageKeys.find((languageKey) => languageKey === language) ??
    languageKeys.find((languageKey) =>
      languageKey.startsWith(language?.split("-")[0] ?? "en")
    ) ??
    "en"
  );
};

const buildForm = (
  preferences: UserPreferences | null,
  defaultDownloadsPath: string
) => ({
  downloadsPath: preferences?.downloadsPath ?? defaultDownloadsPath,
  language: resolveLanguage(preferences?.language),
  preferQuitInsteadOfHiding: preferences?.preferQuitInsteadOfHiding ?? false,
  runAtStartup: preferences?.runAtStartup ?? false,
  startMinimized: preferences?.startMinimized ?? false,
  hideToTrayOnGameStart: preferences?.hideToTrayOnGameStart ?? false,
  allowRemoteControl: preferences?.allowRemoteControl ?? false,
  launchToLibraryPage: preferences?.launchToLibraryPage ?? false,
  enableAutoInstall: preferences?.enableAutoInstall ?? false,
});

export function SettingsContextGeneral() {
  const { t, i18n } = useTranslation("settings");
  const { updateUserPreferences } = useContext(settingsContext);

  const userPreferences = useAppSelector(
    (state) => state.userPreferences.value
  );

  const [defaultDownloadsPath, setDefaultDownloadsPath] = useState("");
  const showRunAtStartup = !window.electron.isPortableVersion;
  const [downloadDirectoryReplacement, setDownloadDirectoryReplacement] =
    useState<DownloadDirectoryReplacementState | null>(null);

  const [form, setForm] = useState(() => buildForm(userPreferences, ""));
  const region = usePriceRegion();

  const currencies = useMemo(
    () => currencyOptions(i18n.language, region),
    [i18n.language, region]
  );

  useEffect(() => {
    window.electron.getDefaultDownloadsPath().then((path) => {
      setDefaultDownloadsPath(path);
    });
  }, []);

  useEffect(() => {
    if (!userPreferences) return;

    setForm(buildForm(userPreferences, defaultDownloadsPath));
  }, [userPreferences, defaultDownloadsPath]);

  const handleChange = (values: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...values }));
    updateUserPreferences(values);
  };

  const handleLanguageChange = (
    event: React.ChangeEvent<HTMLSelectElement>
  ) => {
    const value = event.target.value;
    handleChange({ language: value });
    changeLanguage(value);
  };

  const handleChooseDownloadsPath = async () => {
    const { filePaths } = await window.electron.showOpenDialog({
      defaultPath: form.downloadsPath,
      properties: ["openDirectory"],
    });

    const path = filePaths?.[0];

    if (!path || !defaultDownloadsPath) {
      return;
    }

    const nextAction = prepareDefaultDownloadPathSync(
      userPreferences,
      path,
      defaultDownloadsPath
    );

    if (nextAction.type === "noop") {
      return;
    }

    if (
      nextAction.type === "set-existing" ||
      nextAction.type === "add-and-set"
    ) {
      setForm((prev) => ({
        ...prev,
        downloadsPath: nextAction.nextDefaultPath,
      }));
      await updateUserPreferences(nextAction.nextPreferences);
      return;
    }

    setDownloadDirectoryReplacement({
      nextPath: nextAction.nextPath,
      replaceableDirectories: nextAction.replaceableDirectories,
      selectedReplacementPath: nextAction.recommendedReplacementPath,
    });
  };

  const handleConfirmDownloadDirectoryReplacement = async () => {
    if (!downloadDirectoryReplacement || !defaultDownloadsPath) {
      return;
    }

    const replacement = replaceSavedDownloadDirectoryAndSetDefault(
      userPreferences,
      downloadDirectoryReplacement.nextPath,
      downloadDirectoryReplacement.selectedReplacementPath,
      defaultDownloadsPath
    );

    setForm((prev) => ({
      ...prev,
      downloadsPath: replacement.nextDefaultPath,
    }));
    setDownloadDirectoryReplacement(null);
    await updateUserPreferences(replacement.nextPreferences);
  };

  return (
    <div className="settings-context-panel">
      <div className="settings-context-panel__group">
        <h3>{t("app_basics")}</h3>

        {/* A phone downloads no PC games, and has no tray or login items. */}
        {!isAndroidApp && (
          <TextField
            label={t("downloads_path")}
            value={form.downloadsPath}
            readOnly
            disabled
            rightContent={
              <Button theme="outline" onClick={handleChooseDownloadsPath}>
                {t("change")}
              </Button>
            }
          />
        )}

        <SelectField
          label={t("language")}
          value={form.language}
          onChange={handleLanguageChange}
          options={LANGUAGE_OPTIONS.map((language) => ({
            key: language.option,
            value: language.option,
            label: language.nativeName,
          }))}
        />

        {region && (
          <SelectField
            label={t("price_region")}
            value={region}
            onChange={(event) =>
              void updateUserPreferences({ priceRegion: event.target.value })
            }
            options={currencies}
          />
        )}
      </div>

      <div className="settings-context-panel__group">
        <h3>{t("startup_behavior")}</h3>

        {!isAndroidApp && (
          <>
            <CheckboxField
              label={t("quit_app_instead_hiding")}
              checked={form.preferQuitInsteadOfHiding}
              onChange={() =>
                handleChange({
                  preferQuitInsteadOfHiding: !form.preferQuitInsteadOfHiding,
                })
              }
            />

            <CheckboxField
              label={t("hide_to_tray_on_game_start")}
              checked={form.hideToTrayOnGameStart}
              onChange={() =>
                handleChange({
                  hideToTrayOnGameStart: !form.hideToTrayOnGameStart,
                })
              }
            />

            {showRunAtStartup && (
              <CheckboxField
                label={t("launch_with_system")}
                onChange={() => {
                  handleChange({ runAtStartup: !form.runAtStartup });
                  window.electron.autoLaunch({
                    enabled: !form.runAtStartup,
                    minimized: form.startMinimized,
                  });
                }}
                checked={form.runAtStartup}
              />
            )}

            {showRunAtStartup && (
              <CheckboxField
                label={t("launch_minimized")}
                style={{
                  cursor: form.runAtStartup ? "pointer" : "not-allowed",
                }}
                checked={form.runAtStartup && form.startMinimized}
                disabled={!form.runAtStartup}
                onChange={() => {
                  handleChange({ startMinimized: !form.startMinimized });
                  window.electron.autoLaunch({
                    minimized: !form.startMinimized,
                    enabled: form.runAtStartup,
                  });
                }}
              />
            )}
          </>
        )}

        <CheckboxField
          label={t("launch_hydra_in_library_page")}
          checked={form.launchToLibraryPage}
          onChange={() =>
            handleChange({
              launchToLibraryPage: !form.launchToLibraryPage,
            })
          }
        />
      </div>

      {!isAndroidApp && (
        <div className="settings-context-panel__group">
          <h3>{t("remote_control")}</h3>

          <CheckboxField
            label={t("allow_remote_control")}
            checked={form.allowRemoteControl}
            onChange={() =>
              handleChange({ allowRemoteControl: !form.allowRemoteControl })
            }
          />
          <small>{t("allow_remote_control_hint")}</small>
        </div>
      )}

      {window.electron.platform === "linux" && !isAndroidApp && (
        <div className="settings-context-panel__group">
          <h3>{t("behavior")}</h3>

          <CheckboxField
            label={t("enable_auto_install")}
            checked={form.enableAutoInstall}
            onChange={() =>
              handleChange({ enableAutoInstall: !form.enableAutoInstall })
            }
          />
        </div>
      )}

      <DownloadDirectoryReplacementModal
        visible={downloadDirectoryReplacement !== null}
        nextPath={downloadDirectoryReplacement?.nextPath ?? ""}
        directories={downloadDirectoryReplacement?.replaceableDirectories ?? []}
        selectedReplacementPath={
          downloadDirectoryReplacement?.selectedReplacementPath ?? ""
        }
        onSelectedReplacementPathChange={(path) => {
          setDownloadDirectoryReplacement((current) =>
            current
              ? {
                  ...current,
                  selectedReplacementPath: path,
                }
              : current
          );
        }}
        onClose={() => setDownloadDirectoryReplacement(null)}
        onConfirm={handleConfirmDownloadDirectoryReplacement}
      />
    </div>
  );
}
