import { onReturn } from "./on-return";

const CHECK_MS = 60_000;

/** Runs `check` now, every minute, and when the app comes back. Returns what stops it. */
export const keepChecking = (check: () => Promise<void>) => {
  // Coming back fires two events, and a slow answer can outlast a minute.
  let checking = false;
  const run = async () => {
    if (checking) return;
    checking = true;
    await check().finally(() => {
      checking = false;
    });
  };

  void run();
  const timer = setInterval(() => void run(), CHECK_MS);
  const stopReturn = onReturn(() => void run());
  return () => {
    clearInterval(timer);
    stopReturn();
  };
};
