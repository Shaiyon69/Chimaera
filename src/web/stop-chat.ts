import { messapp } from "@renderer/pages/friends/messapp/client";

/**
 * Everything that must end when the page locks or the person leaves: put it here, a call first,
 * then the chat worker, then the live connections. Runs once each time the open page closes, before
 * any sign-out. Saved data stays.
 */
export const stopChat = () => {
  void messapp.removeAllChannels();
};
