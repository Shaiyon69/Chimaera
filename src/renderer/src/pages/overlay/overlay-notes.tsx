import { useState } from "react";
import { useTranslation } from "react-i18next";

import { OverlayWindow, type WindowFrame } from "./overlay-window";

/** My own notes for the running game, or a general page when none runs. Saved at every key. */
// shortcut: kept in this PC's web storage only; move to the store when notes should sync.
export function OverlayNotes({
  frame,
  gameId,
  title,
}: Readonly<{ frame: WindowFrame; gameId?: string; title?: string }>) {
  const { t } = useTranslation("overlay");
  const key = `overlayNotes:${gameId ?? "general"}`;
  const [text, setText] = useState(() => localStorage.getItem(key) ?? "");
  return (
    <OverlayWindow frame={frame}>
      <h2 className="overlay__title">{t("panel_notes")}</h2>
      <textarea
        className="overlay__notes"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          localStorage.setItem(key, event.target.value);
        }}
        placeholder={
          title ? t("notes_hint_game", { title }) : t("notes_hint_general")
        }
        aria-label={t("panel_notes")}
      />
    </OverlayWindow>
  );
}
