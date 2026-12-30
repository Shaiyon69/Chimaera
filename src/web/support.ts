import { useEffect, useState } from "react";

import { isAppleMobile, type Support, supportFor } from "./support-core";

const ANSWER_MS = 5000;

const canKeepChats = async () => {
  if (
    !("WebAssembly" in globalThis) ||
    !("BroadcastChannel" in globalThis) ||
    !("locks" in navigator)
  )
    return false;
  const worker = new Worker(
    new URL("./chat/storage-check.ts", import.meta.url),
    { type: "module" }
  );
  const answer = await new Promise<boolean>((resolve) => {
    worker.onmessage = ({ data }) => resolve(data === true);
    // Also a browser without module workers.
    worker.onerror = () => resolve(false);
    // Only slow. If chat cannot start either, it says so itself.
    setTimeout(resolve, ANSWER_MS, true);
  });
  worker.terminate();
  return answer;
};

const check = async () =>
  supportFor({
    appleMobile: isAppleMobile(navigator.userAgent, navigator.maxTouchPoints),
    // Came with 18.4. The version is no help: an iPad's Home Screen app does not tell it.
    ios18_4: "Iterator" in globalThis,
    homeScreen: matchMedia("(display-mode: standalone)").matches,
    canKeep: await canKeepChats().catch(() => false),
  });

// Starts with the page, so that it is ready when the account's access is.
const answer = check();

/** Whether this browser can keep chats. Null until known. */
export const useSupport = () => {
  const [support, setSupport] = useState<Support | null>(null);
  useEffect(() => {
    void answer.then(setSupport);
  }, []);
  return support;
};
