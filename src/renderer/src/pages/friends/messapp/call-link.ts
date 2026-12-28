import { logger } from "@renderer/logger";

import {
  type CallLink,
  type CallSignal,
  type TrackKind,
  withoutTcp,
} from "./call-core";
import { iceServers, isGtk } from "./call-media";
import { type CallPath, openCallPath } from "./call-path";

const GATHER_MS = 3000;
/** WebKitGTK never says it is done, so this long without a new address counts. */
const QUIET_MS = 300;
/** How long an offer may go without a connection before the next one. */
const CONNECT_MS = 15_000;
const RETRY_MS = 1000;

/** The one codec every engine here both writes and reads. */
const preferVp8 = (transceiver: RTCRtpTransceiver) => {
  const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs.filter(
    ({ mimeType }) => /^video\/(vp8|rtx)$/i.test(mimeType)
  );
  if (codecs?.length) transceiver.setCodecPreferences(codecs);
};

/** Every address goes out in one message: WebKitGTK loses ones that trickle in. */
const gathered = (pc: RTCPeerConnection) =>
  new Promise<void>((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    const timer = setTimeout(resolve, GATHER_MS);
    if (isGtk()) {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      pc.addEventListener("icecandidate", () => {
        clearTimeout(quiet);
        quiet = setTimeout(resolve, QUIET_MS);
      });
    }
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState !== "complete") return;
      clearTimeout(timer);
      resolve();
    });
  });

/** WebKitGTK spins a core for good once a friend closes a TCP one. */
const usable = (sdp: string) => (isGtk() ? withoutTcp(sdp) : sdp);

const isVideo = (kind: TrackKind) => kind === "camera" || kind === "screen";

export type LinkSignal = Pick<CallSignal, "type" | "key" | "attempt" | "sdp">;

interface LinkOptions {
  /** What I send, when I am the one sending. */
  track?: MediaStreamTrack;
  /** To another window of this app, which needs no servers to be found. */
  local?: boolean;
  send: (signal: LinkSignal) => void;
  onTrack: (track: MediaStreamTrack) => void;
}

/** Keeps one track flowing, starting over whenever its connection fails. */
export const openLink = <
  Link extends Pick<CallLink, "key" | "kind" | "offers">,
>(
  link: Link,
  { track, local, send, onTrack }: LinkOptions
) => {
  let pc: RTCPeerConnection | null = null;
  let path: CallPath = null;
  let attempt = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const drop = () => {
    pc?.close();
    pc = null;
    path?.close();
    path = null;
  };

  const renew = async () => {
    drop();
    const mine = attempt;
    const [servers, way] = local
      ? [[], null]
      : await Promise.all([iceServers(), openCallPath()]);
    // A later attempt can have started while the servers loaded.
    if (closed || attempt !== mine) {
      way?.close();
      return null;
    }
    drop();
    const next = new RTCPeerConnection({ iceServers: servers });
    pc = next;
    path = way;
    next.addEventListener("track", (event) => {
      if (pc === next) onTrack(event.track);
    });
    return next;
  };

  const toFriend = async (sdp: string) =>
    path ? path.outgoing(usable(sdp)) : usable(sdp);
  const fromFriend = async (sdp: string) =>
    path ? path.incoming(usable(sdp)) : usable(sdp);

  const accept = async (signal: LinkSignal) => {
    const current = pc;
    const sdp = await fromFriend(signal.sdp);
    if (pc !== current || current?.signalingState !== "have-local-offer")
      return;
    await current.setRemoteDescription({ type: "answer", sdp });
  };

  const offer = async () => {
    attempt = crypto.randomUUID();
    const mine = attempt;
    clearTimeout(timer);
    timer = setTimeout(retry, CONNECT_MS);
    const next = await renew();
    if (!next) return;
    next.addEventListener("connectionstatechange", () => {
      if (pc !== next) return;
      if (next.connectionState === "connected") clearTimeout(timer);
      if (next.connectionState === "failed") {
        clearTimeout(timer);
        timer = setTimeout(retry, RETRY_MS);
      }
    });
    const transceiver = next.addTransceiver(
      track ?? (isVideo(link.kind) ? "video" : "audio"),
      { direction: track ? "sendonly" : "recvonly" }
    );
    if (isVideo(link.kind)) preferVp8(transceiver);
    await next.setLocalDescription(await next.createOffer());
    await gathered(next);
    if (pc !== next || !next.localDescription) return;
    const sdp = await toFriend(next.localDescription.sdp);
    if (pc !== next) return;
    send({ type: "offer", key: link.key, attempt: mine, sdp });
  };

  const answer = async (signal: LinkSignal) => {
    attempt = signal.attempt;
    const next = await renew();
    if (!next) return;
    await next.setRemoteDescription({
      type: "offer",
      sdp: await fromFriend(signal.sdp),
    });
    if (track) {
      const [transceiver] = next.getTransceivers();
      transceiver.direction = "sendonly";
      await transceiver.sender.replaceTrack(track);
    }
    await next.setLocalDescription(await next.createAnswer());
    await gathered(next);
    if (pc !== next || !next.localDescription) return;
    const sdp = await toFriend(next.localDescription.sdp);
    if (pc !== next) return;
    send({ type: "answer", key: link.key, attempt: signal.attempt, sdp });
  };

  const run = (work: Promise<unknown>) =>
    void work.catch((err) => {
      if (!closed) logger.warn("A call connection failed", link.kind, err);
    });

  function retry() {
    if (!closed) run(offer());
  }

  if (link.offers) run(offer());

  return {
    link,
    receive: (signal: LinkSignal) => {
      if (signal.type === "offer" && !link.offers) run(answer(signal));
      if (
        signal.type === "answer" &&
        link.offers &&
        signal.attempt === attempt &&
        pc?.signalingState === "have-local-offer"
      ) {
        run(accept(signal));
      }
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
      drop();
    },
  };
};

export type OpenLink = ReturnType<typeof openLink<CallLink>>;
