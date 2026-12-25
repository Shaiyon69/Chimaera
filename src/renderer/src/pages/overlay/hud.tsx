import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { logger } from "@renderer/logger";

import { PersonAvatar } from "../friends/person-avatar";
import { CallPeople, Notes } from "./call-people";
import { useHud } from "./use-hud";
import "./hud.scss";

/** What fits the window's height beside a ringing call and the notes. */
const MAX_PEOPLE = 6;

/** The page of the click-through window over a game, see src-tauri/src/hud.rs. */
export default function Hud() {
  const { t } = useTranslation("overlay");
  const { t: tc } = useTranslation("messapp");
  const { call, notes } = useHud();

  useEffect(() => {
    // app.scss paints the page with the app backdrop; the game must show through.
    document.body.style.background = "transparent";
    window.electron
      .hudReady("hud")
      .catch((err) => logger.error("Failed to show the HUD", err));
  }, []);

  const ring = call?.ring;
  return (
    <main className="hud">
      {call?.active && <CallPeople call={call.active} limit={MAX_PEOPLE} />}
      {ring && (
        <section className="hud-card" role="status">
          <PersonAvatar profile={ring.profile} />
          <span className="hud-card__text">
            <strong>{ring.caller}</strong>
            <span>{tc(ring.video ? "calls_you_video" : "calls_you")}</span>
            <span>{t("answer_hint")}</span>
          </span>
        </section>
      )}
      <Notes notes={notes} />
    </main>
  );
}
