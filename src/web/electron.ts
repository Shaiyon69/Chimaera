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
export const chatNewRecoveryCode: Electron["chatNewRecoveryCode"] = chatChannel(
  "chatNewRecoveryCode"
);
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

// Without this the browser may delete the chats when the disk is full. Firefox asks the person,
// so not before there is something to keep. A no changes nothing: the code brings them back.
const keepStorage = () => void navigator.storage?.persist?.().catch(() => {});

const setup = chatChannel("chatSetup");
export const chatSetup: Electron["chatSetup"] = async (...args) => {
  const code = await setup(...args);
  keepStorage();
  return code;
};

const restore = chatChannel("chatRestore");
export const chatRestore: Electron["chatRestore"] = async (...args) => {
  await restore(...args);
  keepStorage();
};

const download = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** The same text as `recovery_file` in src-tauri/chat/src/lib.rs. */
export const chatSaveRecoveryCode: Electron["chatSaveRecoveryCode"] = async (
  code
) => {
  download(
    new Blob([`Chimaera chat recovery code\n\n${code}\n`], {
      type: "text/plain",
    }),
    "chimaera-recovery-code.txt"
  );
  return true;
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
  download(
    new Blob([bytes], { type: "application/octet-stream" }),
    `chimaera-file.${/\/([a-z0-9]+)$/.exec(mime)?.[1] ?? "bin"}`
  );
  return true;
};
