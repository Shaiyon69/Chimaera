import { useEffect } from "react";

import { logger } from "@renderer/logger";

import { FriendScreen } from "./friend-screen";
import { useHud } from "./use-hud";

/** The page of the click-through window over a game, see src-tauri/src/pinned_screen.rs. */
export default function PinnedScreen() {
  const { call, pin } = useHud();

  useEffect(() => {
    // app.scss paints the page with the app backdrop; the game must show through.
    document.body.style.background = "transparent";
    window.electron
      .hudReady("pinned-screen")
      .catch((err) => logger.error("Failed to show the pinned screen", err));
  }, []);

  const screens = call?.active?.screens ?? [];
  const screen = screens.find(({ key }) => key === pin?.key) ?? screens[0];
  return (
    <main className="pinned-screen">
      {screen && <FriendScreen screen={screen} target="pinned-screen" />}
    </main>
  );
}
