import { endForgetting, toForget } from "./forget-core";
import { wipeChat } from "./chat/wipe";

/** Deletes a forgotten account's messages and keys. False while another tab still has them open. */
export const finishForgetting = async (uid: string) => {
  if (!toForget(localStorage).includes(uid)) return true;
  if (!(await wipeChat(uid))) return false;
  endForgetting(localStorage, uid);
  return true;
};
