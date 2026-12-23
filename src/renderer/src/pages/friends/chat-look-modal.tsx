import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon } from "@primer/octicons-react";

import { Modal } from "@renderer/components";
import { logger } from "@renderer/logger";
import {
  CHAT_THEMES,
  CHAT_WALLPAPERS,
  themeVars,
  wallpaperStyle,
  type ChatLook,
} from "./messapp/chat-look-core";

interface ChatLookModalProps {
  visible: boolean;
  look: ChatLook;
  onChange: (change: Partial<ChatLook>) => Promise<void>;
  onClose: () => void;
}

/** Colors and wallpaper of one chat, for everyone in it. */
export function ChatLookModal({
  visible,
  look,
  onChange,
  onClose,
}: Readonly<ChatLookModalProps>) {
  const { t } = useTranslation("messapp");
  const [failed, setFailed] = useState(false);

  const change = async (next: Partial<ChatLook>) => {
    setFailed(false);
    try {
      await onChange(next);
    } catch (err) {
      logger.error("Failed to change chat theme", err);
      setFailed(true);
    }
  };

  return (
    <Modal
      visible={visible}
      title={t("chat_look")}
      description={t("chat_look_hint")}
      onClose={onClose}
    >
      <div
        className="friends__look"
        style={themeVars(look.themeId) as React.CSSProperties}
      >
        <h3 className="friends__heading">{t("chat_colors")}</h3>
        <div className="friends__look-grid">
          {CHAT_THEMES.map(({ id, own, ownText }) => (
            <button
              key={id}
              type="button"
              className="friends__look-option"
              aria-pressed={look.themeId === id}
              onClick={() => void change({ themeId: id })}
            >
              <span
                className="friends__look-color"
                style={{ background: own, color: ownText }}
              >
                {look.themeId === id && <CheckIcon size={20} />}
              </span>
              {t(`theme_${id}`)}
            </button>
          ))}
        </div>

        <h3 className="friends__heading">{t("chat_wallpaper")}</h3>
        <div className="friends__look-grid">
          {CHAT_WALLPAPERS.map(({ id }) => (
            <button
              key={id}
              type="button"
              className="friends__look-option"
              aria-pressed={look.wallpaper === id}
              onClick={() => void change({ wallpaper: id })}
            >
              <span className="friends__look-paper" style={wallpaperStyle(id)}>
                {look.wallpaper === id && <CheckIcon size={20} />}
              </span>
              {t(`wallpaper_${id}`)}
            </button>
          ))}
        </div>
        {failed && (
          <p className="friends__error" role="alert">
            {t("action_failed")}
          </p>
        )}
      </div>
    </Modal>
  );
}
