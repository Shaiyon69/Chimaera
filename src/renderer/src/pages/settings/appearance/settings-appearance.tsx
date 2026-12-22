import { useCallback, useContext, useEffect, useState } from "react";
import "./settings-appearance.scss";
import { ThemeActions, ThemeCard, ThemePlaceholder } from "./index";
import type { Theme } from "@types";
import { ImportThemeModal } from "./modals/import-theme-modal";
import { settingsContext } from "@renderer/context";
import { useNavigate } from "react-router-dom";
import { levelDBService } from "@renderer/services/leveldb.service";
import { useTranslation } from "react-i18next";
import { THEME_PRESETS, getPresetId, setPreset } from "@renderer/themes";

interface SettingsAppearanceProps {
  appearance: {
    theme: string | null;
    authorId: string | null;
    authorName: string | null;
  };
}

export function SettingsAppearance({
  appearance,
}: Readonly<SettingsAppearanceProps>) {
  const [themes, setThemes] = useState<Theme[]>([]);
  const [isImportThemeModalVisible, setIsImportThemeModalVisible] =
    useState(false);
  const [importTheme, setImportTheme] = useState<{
    theme: string;
    authorId: string;
    authorName: string;
  } | null>(null);
  const [hasShownModal, setHasShownModal] = useState(false);

  const { t } = useTranslation("settings");
  const [presetId, setPresetId] = useState(getPresetId);
  const { clearTheme } = useContext(settingsContext);
  const navigate = useNavigate();

  const loadThemes = useCallback(async () => {
    const themesList = (await levelDBService.values("themes")) as Theme[];
    setThemes(themesList);
  }, []);

  useEffect(() => {
    loadThemes();
  }, [loadThemes]);

  useEffect(() => {
    const unsubscribe = window.electron.onCustomThemeUpdated(() => {
      loadThemes();
    });

    return () => unsubscribe();
  }, [loadThemes]);

  useEffect(() => {
    if (
      appearance.theme &&
      appearance.authorId &&
      appearance.authorName &&
      !hasShownModal
    ) {
      setIsImportThemeModalVisible(true);
      setImportTheme({
        theme: appearance.theme,
        authorId: appearance.authorId,
        authorName: appearance.authorName,
      });
      setHasShownModal(true);

      navigate("/settings", { replace: true });
      clearTheme();
    }
  }, [
    appearance.theme,
    appearance.authorId,
    appearance.authorName,
    navigate,
    hasShownModal,
    clearTheme,
  ]);

  const onThemeImported = useCallback(() => {
    setIsImportThemeModalVisible(false);
    setImportTheme(null);
    loadThemes();
  }, [loadThemes]);

  return (
    <div className="settings-context-panel settings-context-panel--single">
      <div className="settings-context-panel__group">
        <h3>{t("theme_presets")}</h3>
        <div className="theme-presets">
          {THEME_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="theme-presets__item"
              aria-pressed={presetId === preset.id}
              onClick={() => {
                setPreset(preset.id);
                setPresetId(preset.id);
              }}
            >
              <span
                className="theme-presets__swatch"
                style={{
                  background: `linear-gradient(135deg, ${preset.preview[0]} 0 45%, ${preset.preview[1]} 45% 75%, ${preset.preview[2]} 75%)`,
                }}
              />
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-context-panel__group">
        <h3>{t("custom_themes")}</h3>
        <ThemeActions onListUpdated={loadThemes} themesCount={themes.length} />

        <div className="settings-appearance__themes">
          {!themes.length ? (
            <ThemePlaceholder onListUpdated={loadThemes} />
          ) : (
            [...themes]
              .sort(
                (a, b) =>
                  new Date(b.updatedAt).getTime() -
                  new Date(a.updatedAt).getTime()
              )
              .map((theme) => (
                <ThemeCard
                  key={theme.id}
                  theme={theme}
                  onListUpdated={loadThemes}
                />
              ))
          )}
        </div>
      </div>

      {importTheme && (
        <ImportThemeModal
          visible={isImportThemeModalVisible}
          onClose={() => {
            setIsImportThemeModalVisible(false);
            clearTheme();
            setHasShownModal(false);
          }}
          onThemeImported={onThemeImported}
          themeName={importTheme.theme}
          authorId={importTheme.authorId}
          authorName={importTheme.authorName}
        />
      )}
    </div>
  );
}
