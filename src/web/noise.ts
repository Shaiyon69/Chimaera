import { logger } from "@renderer/logger";
import { setWebNoiseModel } from "@renderer/pages/friends/messapp/call-media";

import workletUrl from "../renderer/public/noise-worklet.js?url";
import modelUrl from "../renderer/public/noise.wasm?url";
import { isPhoneOrTablet } from "./support-core";

const CACHE = "noise-model";
/** A call does not wait longer. The download goes on for the next one. */
const WAIT_MS = 2000;

const openCache = async () => {
  try {
    return await caches.open(CACHE);
  } catch (err) {
    // A private window can refuse it.
    logger.warn("The noise model cannot be kept", err);
    return null;
  }
};

const load = async () => {
  const cache = await openCache();
  const kept = await cache?.match(modelUrl);
  if (kept) return kept.blob();
  const response = await fetch(modelUrl);
  if (!response.ok) throw new Error(`No noise model: ${response.status}`);
  const model = await response.blob();
  try {
    // The address changes with the model, so what is there is an older one.
    for (const old of (await cache?.keys()) ?? []) await cache?.delete(old);
    await cache?.put(modelUrl, new Response(model));
  } catch (err) {
    logger.warn("The noise model was not kept", err);
  }
  return model;
};

let loading: Promise<Blob> | undefined;

const loadInTime = async () => {
  loading ??= load().finally(() => {
    loading = undefined;
  });
  const model = await Promise.race([
    loading,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("The noise model is not here yet")),
        WAIT_MS
      )
    ),
  ]);
  return model.arrayBuffer();
};

if (
  !isPhoneOrTablet(
    navigator.userAgent,
    navigator.maxTouchPoints,
    matchMedia("(pointer: coarse)").matches
  )
)
  setWebNoiseModel({ load: loadInTime, worklet: workletUrl });
