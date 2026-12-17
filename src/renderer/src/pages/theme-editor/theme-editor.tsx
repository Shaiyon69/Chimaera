import { useCallback, useEffect, useMemo, useState } from "react";
import "./theme-editor.scss";
import Editor from "@monaco-editor/react";
import { AchievementCustomNotificationPosition, Theme } from "@types";
import { useSearchParams } from "react-router-dom";
import { SelectField } from "@renderer/components";
import {
  CheckIcon,
  UploadIcon,
  TrashIcon,
  PlayIcon,
} from "@primer/octicons-react";
import { useTranslation } from "react-i18next";
import cn from "classnames";
import { injectCustomCss, getAchievementSoundVolume } from "@renderer/helpers";
import { AchievementNotificationItem } from "@renderer/components/achievements/notification/achievement-notification";
import { generateAchievementCustomNotificationTest } from "@shared";
import { levelDBService } from "@renderer/services/leveldb.service";
import app from "../../app.scss?inline";
import styles from "../../components/achievements/notification/achievement-notification.scss?inline";
import root from "react-shadow";

const notificationVariations = {
  default: "default",
  rare: "rare",
  platinum: "platinum",
  hidden: "hidden",
};

export default function ThemeEditor() {
  const [searchParams] = useSearchParams();
  const [theme, setTheme] = useState<Theme | null>(null);
  const [code, setCode] = useState("");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [soundPath, setSoundPath] = useState<string>("");

  const [isClosingNotifications, setIsClosingNotifications] = useState(false);

  const themeId = searchParams.get("themeId");

  const { t, i18n } = useTranslation("settings");

  const [notificationVariation, setNotificationVariation] =
    useState<keyof typeof notificationVariations>("default");
  const [notificationAlignment, setNotificationAlignment] =
    useState<AchievementCustomNotificationPosition>("top-left");

  const [shadowRootRef, setShadowRootRef] = useState<HTMLElement | null>(null);
  const [themes, setThemes] = useState<Theme[]>([]);

  useEffect(() => {
    levelDBService
      .values("themes")
      .then((values) => setThemes(values as Theme[]));
  }, []);

  const achievementPreview = useMemo(() => {
    return {
      achievement: generateAchievementCustomNotificationTest(t, i18n.language, {
        isRare: notificationVariation === "rare",
        isHidden: notificationVariation === "hidden",
        isPlatinum: notificationVariation === "platinum",
      }),
      position: notificationAlignment,
    };
  }, [t, i18n.language, notificationVariation, notificationAlignment]);

  useEffect(() => {
    window.document.title = "Chimaera - Theme Editor";
  }, []);

  useEffect(() => {
    if (themeId) {
      levelDBService.get(themeId, "themes").then((loadedTheme) => {
        const theme = loadedTheme as Theme | null;
        if (theme) {
          setTheme(theme);
          setCode(theme.code);
          if (theme.originalSoundPath) {
            setSoundPath(theme.originalSoundPath);
          }
          if (shadowRootRef) {
            injectCustomCss(theme.code, shadowRootRef);
          }
        }
      });
    }
  }, [themeId, shadowRootRef]);

  const handleSave = useCallback(async () => {
    if (theme) {
      await window.electron.updateCustomTheme(theme.id, code);
      setHasUnsavedChanges(false);
      setIsClosingNotifications(true);
      setTimeout(() => {
        if (shadowRootRef) {
          injectCustomCss(code, shadowRootRef);
        }

        setIsClosingNotifications(false);
      }, 450);
    }
  }, [code, theme, shadowRootRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        handleSave();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [code, handleSave, theme]);

  const handleEditorChange = (value: string | undefined) => {
    if (value !== undefined) {
      setCode(value);
      setHasUnsavedChanges(true);
    }
  };

  const handleSelectSound = useCallback(async () => {
    if (!theme) return;

    const { filePaths } = await window.electron.showOpenDialog({
      properties: ["openFile"],
      filters: [
        {
          name: "Audio",
          extensions: ["wav", "mp3", "ogg", "m4a"],
        },
      ],
    });

    if (filePaths && filePaths.length > 0) {
      const originalPath = filePaths[0];
      await window.electron.copyThemeAchievementSound(theme.id, originalPath);
      const updatedTheme = (await levelDBService.get(
        theme.id,
        "themes"
      )) as Theme | null;
      if (updatedTheme) {
        setTheme(updatedTheme);
        if (updatedTheme.originalSoundPath) {
          setSoundPath(updatedTheme.originalSoundPath);
        }
      }
    }
  }, [theme]);

  const handleRemoveSound = useCallback(async () => {
    if (!theme) return;

    await window.electron.removeThemeAchievementSound(theme.id);
    const updatedTheme = (await levelDBService.get(
      theme.id,
      "themes"
    )) as Theme | null;
    if (updatedTheme) {
      setTheme(updatedTheme);
    }
    setSoundPath("");
  }, [theme]);

  const handlePreviewSound = useCallback(async () => {
    if (!theme) return;

    let soundUrl: string;

    if (theme.hasCustomSound) {
      const themeSoundUrl = await window.electron.getThemeSoundDataUrl(
        theme.id
      );
      if (themeSoundUrl) {
        soundUrl = themeSoundUrl;
      } else {
        const defaultSound = (
          await import("@renderer/assets/audio/achievement.wav")
        ).default;
        soundUrl = defaultSound;
      }
    } else {
      const defaultSound = (
        await import("@renderer/assets/audio/achievement.wav")
      ).default;
      soundUrl = defaultSound;
    }

    const volume = await getAchievementSoundVolume();
    const audio = new Audio(soundUrl);
    audio.volume = volume;
    audio.play();
  }, [theme]);

  const achievementCustomNotificationPositionOptions = useMemo(() => {
    return [
      "top-left",
      "top-center",
      "top-right",
      "bottom-left",
      "bottom-center",
      "bottom-right",
    ].map((position) => ({
      key: position,
      value: position,
      label: t(position),
    }));
  }, [t]);

  const variationOptions = Object.values(
    notificationVariations
  ) as (keyof typeof notificationVariations)[];

  return (
    <div className="theme-editor">
      <aside className="theme-editor__themes">
        <h2 className="theme-editor__label">{t("theme_editor_themes")}</h2>
        <ul className="theme-editor__theme-list">
          {themes.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={cn("theme-editor__theme", {
                  "theme-editor__theme--current": item.id === theme?.id,
                })}
                aria-current={item.id === theme?.id ? "page" : undefined}
                onClick={() =>
                  item.id !== theme?.id &&
                  window.electron.openEditorWindow(item.id)
                }
              >
                <span className="theme-editor__theme-swatch" aria-hidden="true">
                  <span />
                  <span />
                </span>
                <span className="theme-editor__theme-text">
                  <span className="theme-editor__theme-name">{item.name}</span>
                  <span className="theme-editor__theme-meta">
                    {item.authorName ?? t("theme_editor_custom")}
                  </span>
                </span>
                {item.isActive && (
                  <span className="theme-editor__theme-active">
                    <CheckIcon size={14} />
                    {t("theme_editor_in_use")}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="theme-editor__main">
        <header className="theme-editor__header">
          <h1 className="theme-editor__title">{theme?.name}</h1>
          {hasUnsavedChanges && (
            <span className="theme-editor__chip">
              {t("theme_editor_unsaved")}
            </span>
          )}
          <span className="theme-editor__spacer" />
          <button
            type="button"
            className="theme-editor__save"
            onClick={handleSave}
          >
            <CheckIcon size={18} />
            {t("editor_tab_save")}
          </button>
        </header>

        <section className="theme-editor__code">
          <div className="theme-editor__code-head">
            <h2 className="theme-editor__label">{t("theme_editor_code")}</h2>
            <span className="theme-editor__hint">
              {t("theme_editor_save_hint")}
            </span>
          </div>
          <div className="theme-editor__editor">
            <Editor
              theme="vs-dark"
              defaultLanguage="css"
              value={code}
              onChange={handleEditorChange}
              options={{
                minimap: { enabled: false },
                fontSize: 14,
                lineNumbers: "on",
                wordWrap: "on",
                automaticLayout: true,
                scrollBeyondLastLine: false,
                padding: { top: 12 },
              }}
            />
          </div>
        </section>
      </main>

      <aside className="theme-editor__preview">
        <h2 className="theme-editor__label">
          {t("theme_editor_live_preview")}
        </h2>

        <div className="theme-editor__preview-card">
          <div className="theme-editor__notification-preview-wrapper">
            <root.div>
              <style type="text/css">
                {app} {styles}
              </style>
              <section ref={setShadowRootRef}>
                <AchievementNotificationItem
                  position={achievementPreview.position}
                  achievement={achievementPreview.achievement}
                  isClosing={isClosingNotifications}
                />
              </section>
            </root.div>
          </div>

          <div className="theme-editor__group">
            <h3 className="theme-editor__group-title">{t("variation")}</h3>
            <div className="theme-editor__chips">
              {variationOptions.map((variation) => (
                <button
                  key={variation}
                  type="button"
                  className={cn("theme-editor__chip-button", {
                    "theme-editor__chip-button--on":
                      notificationVariation === variation,
                  })}
                  aria-pressed={notificationVariation === variation}
                  onClick={() => setNotificationVariation(variation)}
                >
                  {t(variation)}
                </button>
              ))}
            </div>
          </div>

          <SelectField
            label={t("alignment")}
            value={notificationAlignment}
            onChange={(e) =>
              setNotificationAlignment(
                e.target.value as AchievementCustomNotificationPosition
              )
            }
            options={achievementCustomNotificationPositionOptions}
          />

          <div className="theme-editor__group">
            <h3 className="theme-editor__group-title">
              {t("theme_editor_sound")}
            </h3>
            <p className="theme-editor__sound-path" title={soundPath}>
              {soundPath || t("no_sound_file_selected")}
            </p>
            <div className="theme-editor__chips">
              <button
                type="button"
                className="theme-editor__chip-button"
                onClick={handleSelectSound}
              >
                <UploadIcon size={14} />
                {t("select")}
              </button>
              {theme?.hasCustomSound && (
                <button
                  type="button"
                  className="theme-editor__chip-button"
                  onClick={handleRemoveSound}
                >
                  <TrashIcon size={14} />
                  {t("remove")}
                </button>
              )}
              <button
                type="button"
                className="theme-editor__chip-button"
                onClick={handlePreviewSound}
              >
                <PlayIcon size={14} />
                {t("preview")}
              </button>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
