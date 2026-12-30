import {
  getCall,
  leaveCall,
} from "@renderer/pages/friends/messapp/call-session";
import {
  loseE2ee,
  reopenE2ee,
  stopE2ee,
} from "@renderer/pages/friends/messapp/e2ee-chat";
import { messapp } from "@renderer/pages/friends/messapp/client";
import { resetUnread } from "@renderer/pages/friends/messapp/unread";
import { closeChat, setEndListener, setPageCall } from "./chat/session";

setEndListener((why) => {
  if (why === "removed") reopenE2ee();
  else loseE2ee(why === "moved" ? "elsewhere" : "error");
});

setPageCall({ isOn: () => getCall() !== null, end: leaveCall });

/**
 * Everything that must end when the page locks or the person leaves: put it here, a call first,
 * then the chat worker, then the live connections. Runs once each time the open page closes, before
 * any sign-out. Saved data stays.
 */
export const stopChat = () => {
  leaveCall();
  stopE2ee();
  closeChat();
  void messapp.removeAllChannels();
  // The next person to sign in here must not see this one's unread marks.
  resetUnread();
};
