// The page's side of the chat worker.
import type { FromWorker, ToWorker } from "./messages";

const STOPPED = "Chat stopped. Reload the page to go on.";

export interface ChatClient {
  /** This browser had chat data and lost it. What was left is cleared, so chat asks for the recovery code. */
  lost: boolean;
  /** The app's chat channels with the same arguments, the access token first. Rejects with the message text, as the app does. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  invoke: (channel: string, ...args: unknown[]) => Promise<any>;
  /** Ends the worker at once and frees its storage for another tab. */
  stop: () => void;
}

/** Starts the account's chat worker. Fails while another tab of this browser has it open. */
export async function openChat(
  uid: string,
  onRoomsChanged: (rooms: string[]) => void,
  /** The worker died by itself. Its open calls are rejected first. */
  onCrash: () => void = () => {}
): Promise<ChatClient> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
  const waiting = new Map<
    number,
    { resolve: (answer: unknown) => void; reject: (error: string) => void }
  >();
  let lastId = 0;
  let running = true;

  const stop = () => {
    running = false;
    worker.terminate();
    waiting.forEach(({ reject }) => reject(STOPPED));
    waiting.clear();
  };

  const ask = (request: { uid: string } | { channel: string; args: string }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new Promise<any>((resolve, reject) => {
      if (!running) return reject(STOPPED);
      const id = ++lastId;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, ...request } satisfies ToWorker);
    });

  const crashed = () => {
    if (!running) return;
    stop();
    onCrash();
  };

  worker.onerror = crashed;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if ("stopped" in data) return crashed();
    if ("rooms" in data) return onRoomsChanged(JSON.parse(data.rooms));
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) request?.reject(data.error);
    else request?.resolve(JSON.parse(data.answer));
  };

  try {
    const { lost } = await ask({ uid });
    return {
      lost,
      invoke: (channel, ...args) =>
        ask({ channel, args: JSON.stringify(args) }),
      stop,
    };
  } catch (error) {
    stop();
    throw error;
  }
}
