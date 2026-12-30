// The page's side of the chat worker.
import {
  endAllTransfers,
  endTransfer,
  reportTransfer,
} from "../../renderer/src/pages/friends/messapp/file-progress-core";
import { onAskedToLeave } from "../../renderer/src/pages/friends/messapp/one-tab";
import type { FromWorker, ToWorker } from "./messages";

/** The page's call. It ends when another tab takes the chats, so its line can still be written. */
export interface PageCall {
  isOn: () => boolean;
  end: () => void;
}

// Takes minutes with many old photos, and the next tab goes on where it was cut off.
const CAN_BE_CUT_OFF = "chatImportAll";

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
  /**
   * The worker ended, and not by `stop`. Moved: another tab took over, after the open calls
   * finished. If not, it crashed, and its open calls were rejected.
   */
  onEnd: (moved: boolean) => void = () => {},
  call: PageCall = { isOn: () => false, end: () => {} }
): Promise<ChatClient> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
  const waiting = new Map<
    number,
    {
      channel?: string;
      resolve: (answer: unknown) => void;
      reject: (error: string) => void;
    }
  >();
  let lastId = 0;
  let running = true;
  let opened = false;
  let leaving = false;

  const stop = () => {
    running = false;
    stopListening();
    worker.terminate();
    endAllTransfers();
    waiting.forEach(({ reject }) => reject(STOPPED));
    waiting.clear();
  };

  const ask = (request: { uid: string } | { channel: string; args: string }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    new Promise<any>((resolve, reject) => {
      if (!running || leaving) return reject(STOPPED);
      const id = ++lastId;
      const channel = "channel" in request ? request.channel : undefined;
      waiting.set(id, { channel, resolve, reject });
      worker.postMessage({ id, ...request } satisfies ToWorker);
    });

  const end = (moved: boolean) => {
    if (!running) return;
    stop();
    onEnd(moved);
  };
  const crashed = () => end(false);
  const leaveWhenDone = () => {
    const open = [...waiting.values()];
    if (leaving && open.every((c) => c.channel === CAN_BE_CUT_OFF)) end(true);
  };

  const stopListening = onAskedToLeave(
    uid,
    () => {
      if (!opened) return false;
      if (call.isOn()) {
        // The next ask finds the line about the call already on its way into the chat.
        call.end();
        return false;
      }
      leaving = true;
      // After the answer to the other tab: ending closes the channel.
      setTimeout(leaveWhenDone);
      return true;
    },
    call.isOn
  );

  worker.onerror = crashed;
  worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if ("stopped" in data) return crashed();
    if ("rooms" in data) return onRoomsChanged(JSON.parse(data.rooms));
    if ("transfer" in data) return reportTransfer(data.transfer);
    if ("transferEnded" in data) return endTransfer(data.transferEnded);
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if ("error" in data) request?.reject(data.error);
    else request?.resolve(JSON.parse(data.answer));
    leaveWhenDone();
  };

  try {
    const { lost } = await ask({ uid });
    opened = true;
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
