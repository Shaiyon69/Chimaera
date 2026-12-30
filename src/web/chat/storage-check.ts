// A worker that saves and deletes a little, the way the chat worker does. Trying is the only way
// to know: some private windows can store chats and some cannot.
import { loadSecrets, saveSecrets } from "./secrets";

/** Only workers have it, so TypeScript's list for pages lacks it. */
interface LockedFile {
  write: (bytes: Uint8Array) => number;
  flush: () => void;
  getSize: () => number;
  close: () => void;
}

const check = async () => {
  // Each tab has its own, because an open file is locked.
  const name = `check-${crypto.randomUUID()}`;
  await saveSecrets(name, new Uint8Array(1));
  const kept = await loadSecrets(name);
  await saveSecrets(name, undefined);

  const root = await navigator.storage.getDirectory();
  const file = (await root.getFileHandle(name, {
    create: true,
  })) as FileSystemFileHandle & {
    createSyncAccessHandle: () => Promise<LockedFile>;
  };
  try {
    const access = await file.createSyncAccessHandle();
    access.write(new Uint8Array(1));
    access.flush();
    const size = access.getSize();
    access.close();
    return kept?.length === 1 && size === 1;
  } finally {
    await root.removeEntry(name);
  }
};

check().then(
  (works) => globalThis.postMessage(works),
  () => globalThis.postMessage(false)
);
