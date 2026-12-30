import type { Transfer } from "../../renderer/src/pages/friends/messapp/file-progress-core";

/** The first request starts the account's chat, every later one is a call. */
export type ToWorker =
  | { id: number; uid: string }
  | { id: number; channel: string; args: string };

/** Answers are JSON. `rooms` and the transfers of large files belong to no request. `stopped` means the worker cannot go on. */
export type FromWorker =
  | { id: number; answer: string }
  | { id: number; error: string }
  | { rooms: string }
  | { transfer: Transfer }
  | { transferEnded: number }
  | { stopped: true };
