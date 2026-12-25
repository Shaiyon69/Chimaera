import { useEffect, useState } from "react";

import { logger } from "@renderer/logger";

import type { CallCommand, HudView } from "../friends/messapp/call-view-core";

/** The main window's call and the newest chat notifications. */
export const useHud = () => {
  const [view, setView] = useState<HudView>({
    call: null,
    notes: [],
    pin: null,
    canPin: false,
  });
  useEffect(() => {
    // A change that lands while the first view loads is newer than it.
    let changed = false;
    let gone = false;
    const unsubscribe = window.electron.onHudChanged((next) => {
      changed = true;
      setView(next);
    });
    window.electron
      .getHud()
      .then((first) => !changed && !gone && setView(first))
      .catch((err) => logger.error("Failed to load the call", err));
    return () => {
      gone = true;
      unsubscribe();
    };
  }, []);
  return view;
};

export const sendCallCommand = (command: CallCommand) => {
  window.electron
    .sendCallCommand(command)
    .catch((err) => logger.error("Failed to reach the call", err));
};
