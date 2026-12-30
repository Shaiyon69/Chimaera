// The website's version of each window.electron channel its pages use. One export per channel, with
// the name it has in src/preload/index.ts. `yarn web:build` fails when a page uses one that is not
// here (scripts/web-parity.mjs).
import { announceRooms, chatChannel, listenToRooms } from "./chat/session";

type Electron = typeof window.electron;

export const platform = "web";

export const openExternal: Electron["openExternal"] = async (url) => {
  window.open(url, "_blank", "noopener,noreferrer");
};

// shortcut: a browser may refuse a copy that waited for the server first, when Safari does so
export const clipboard: Pick<Electron["clipboard"], "writeText"> = {
  writeText: (text) => navigator.clipboard.writeText(text),
};

// Chat runs in its own worker (src/web/chat).
export const chatStatus: Electron["chatStatus"] = chatChannel("chatStatus");
export const chatDevices: Electron["chatDevices"] = chatChannel("chatDevices");
export const chatRemoveDevice: Electron["chatRemoveDevice"] =
  chatChannel("chatRemoveDevice");
export const chatSend: Electron["chatSend"] = chatChannel("chatSend");
export const chatSendFile: Electron["chatSendFile"] =
  chatChannel("chatSendFile");
export const chatFile: Electron["chatFile"] = chatChannel("chatFile");
export const chatImportAll: Electron["chatImportAll"] =
  chatChannel("chatImportAll");
export const chatGroupCreate: Electron["chatGroupCreate"] =
  chatChannel("chatGroupCreate");
export const chatGroupSend: Electron["chatGroupSend"] =
  chatChannel("chatGroupSend");
export const chatGroupSendFile: Electron["chatGroupSendFile"] =
  chatChannel("chatGroupSendFile");
export const chatGroupSync: Electron["chatGroupSync"] =
  chatChannel("chatGroupSync");
export const chatGroupAdd: Electron["chatGroupAdd"] =
  chatChannel("chatGroupAdd");
export const chatGroupRemove: Electron["chatGroupRemove"] =
  chatChannel("chatGroupRemove");
export const chatGroupLeave: Electron["chatGroupLeave"] =
  chatChannel("chatGroupLeave");
export const chatSync: Electron["chatSync"] = chatChannel("chatSync");
export const chatHistory: Electron["chatHistory"] = chatChannel("chatHistory");
export const chatPreview: Electron["chatPreview"] = chatChannel("chatPreview");
export const chatSearch: Electron["chatSearch"] = chatChannel("chatSearch");
export const chatCollection: Electron["chatCollection"] =
  chatChannel("chatCollection");
export const chatPeerReady: Electron["chatPeerReady"] =
  chatChannel("chatPeerReady");
export const chatSafetyNumber: Electron["chatSafetyNumber"] =
  chatChannel("chatSafetyNumber");
export const chatVerify: Electron["chatVerify"] = chatChannel("chatVerify");
export const chatAcceptKey: Electron["chatAcceptKey"] =
  chatChannel("chatAcceptKey");

const restore = chatChannel("chatRestore");
export const chatRestore: Electron["chatRestore"] = async (...args) => {
  await restore(...args);
  // Without this the browser may delete the chats when the disk is full. Firefox asks the person,
  // so not before there is something to keep. A no changes nothing: the code brings them back.
  void navigator.storage?.persist?.().catch(() => {});
};

export const onChatRoomsChanged: Electron["onChatRoomsChanged"] = listenToRooms;

export const announceChatRooms: Electron["announceChatRooms"] = async (rooms) =>
  announceRooms(rooms);

// shortcut: no link cards for what is typed here, until the website can ask for them
export const chatLinkPreview: Electron["chatLinkPreview"] = async () => null;

// shortcut: the saved file has a plain name, until saving gets the sender's file name
export const chatSaveFile: Electron["chatSaveFile"] = async (...args) => {
  const { mime, data } = await chatFile(...args);
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
  // Never the sender's type, so the browser saves it and does not open it on this address.
  const url = URL.createObjectURL(
    new Blob([bytes], { type: "application/octet-stream" })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `chimaera-file.${/\/([a-z0-9]+)$/.exec(mime)?.[1] ?? "bin"}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
};
