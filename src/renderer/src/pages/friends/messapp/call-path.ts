import { logger } from "@renderer/logger";

import {
  icePassword,
  type OpenedCallPath,
  udpAddresses,
  udpRelay,
  withAddresses,
} from "./call-core";
import { isGtk, relayServers } from "./call-media";

const outgoing = async (path: OpenedCallPath, sdp: string) => {
  const own = udpAddresses(sdp).find((one) => one.startsWith(`${path.ip}:`));
  if (!own) throw new Error("The webview gave no address of its own");
  await window.electron.joinCallPath(path.id, {
    webkit: Number(own.split(":")[1]),
    ownPassword: icePassword(sdp),
  });
  return withAddresses(sdp, [
    ...(path.direct ? [{ address: path.direct, type: "srflx" as const }] : []),
    ...(path.relayed
      ? [{ address: path.relayed, type: "relay" as const }]
      : []),
  ]);
};

const incoming = async (path: OpenedCallPath, sdp: string) => {
  const ports = await window.electron.joinCallPath(path.id, {
    password: icePassword(sdp),
    peers: udpAddresses(sdp),
  });
  return withAddresses(
    sdp,
    [0, 1].flatMap((relayed) =>
      ports
        .map((pair) => pair[relayed])
        .filter((port) => port !== null)
        .map((port) => ({
          address: `${path.ip}:${port}`,
          type: "host" as const,
          last: relayed === 1,
        }))
    )
  );
};

/** Linux's way past home routers. Null elsewhere, and when it does not work. */
export const openCallPath = async () => {
  if (!isGtk()) return null;
  const path = await window.electron
    .openCallPath(udpRelay(await relayServers()))
    .catch((err) => {
      logger.warn("Calls only work close by", err);
      return null;
    });
  if (!path) return null;
  /** The call goes on without the path when it fails. */
  const through =
    (change: typeof outgoing) =>
    (sdp: string): Promise<string> =>
      change(path, sdp).catch((err) => {
        logger.warn("A call goes on without its path", err);
        return sdp;
      });
  return {
    outgoing: through(outgoing),
    incoming: through(incoming),
    close: () => void window.electron.closeCallPath(path.id),
  };
};

export type CallPath = Awaited<ReturnType<typeof openCallPath>>;
