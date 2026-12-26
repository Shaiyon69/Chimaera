import { createContext } from "react";

/** Opens a link from a message. The overlay sets its own browser, as another window opens behind the game. */
export const OpenLinkContext = createContext((url: string): void => {
  void window.electron.openExternal(url);
});
