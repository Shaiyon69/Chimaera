// The browser's side of notifications: its one subscription, whoever is signed in.

/** The public half of the server's VAPID key pair, made for everyone to see. */
const SERVER_KEY =
  "BA3FIq7oVwbWh7XJts1tDaJlk_YwkDRfn-YKhJzEoIkO5EDbJMaQ1_dMLTdfodu4VcsCDbBG6DC2r5v0AzgO25s";

export const supportsPush =
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

let drops = 0;
let dropping: Promise<void> = Promise.resolve();

/** Takes away what is on screen: the open page shows it better. */
export const clearShown = async () => {
  const worker = await navigator.serviceWorker?.getRegistration();
  const shown = (await worker?.getNotifications()) ?? [];
  for (const notification of shown) notification.close();
};

const drop = async () => {
  if (!supportsPush) return;
  const worker = await navigator.serviceWorker.getRegistration();
  await (await worker?.pushManager.getSubscription())?.unsubscribe();
  await clearShown();
};

/** Ends the subscription, so nothing arrives even when the server could not be told. The server
 * switches the address off when it finds it gone. */
export const dropSubscription = () => {
  drops++;
  dropping = drop();
  return dropping;
};

/** The current subscription, or a new one. Needs the permission. */
export const subscribe = async () => {
  await dropping.catch(() => {});
  const before = drops;
  await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  const { pushManager } = await navigator.serviceWorker.ready;
  const subscription =
    (await pushManager.getSubscription()) ??
    (await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: SERVER_KEY,
    }));
  if (before === drops) return subscription;
  await subscription.unsubscribe();
  throw new Error("Notifications were turned off meanwhile");
};
