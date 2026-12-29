// The chat worker: the only place on the website with chat keys. The page gets plain text and
// errors, never a key or encryption state, and nothing here writes to the console.
import init, { call, start } from "../../../out/chat-web/chat_web.js";
import type { FromWorker, ToWorker } from "./messages";
import { loadSecrets, saveSecrets } from "./secrets";

const post = (message: FromWorker) => globalThis.postMessage(message);

const open = async (uid: string) => {
  await init();
  const lost = await start(uid, await loadSecrets(uid), (secrets) =>
    // The Rust side hands over its own copy, never shared memory.
    saveSecrets(uid, secrets as Uint8Array<ArrayBuffer> | undefined)
  );
  return JSON.stringify({ lost });
};

globalThis.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    const answer =
      "uid" in data
        ? await open(data.uid)
        : await call(data.channel, data.args, (rooms) => post({ rooms }));
    post({ id: data.id, answer });
  } catch (error) {
    post({
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// A crash in the Rust code ends up here, and its call never answers.
const stopped = (event: Event) => {
  event.preventDefault();
  post({ stopped: true });
};
globalThis.addEventListener("error", stopped);
globalThis.addEventListener("unhandledrejection", stopped);
