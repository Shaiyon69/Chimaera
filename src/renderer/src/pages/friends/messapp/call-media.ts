import { isMobile } from "@renderer/helpers";
import { logger } from "@renderer/logger";

import { messapp } from "./client";

const NOISE_OFF_KEY = "messapp-noise-reduction-off";
const STUN: RTCIceServer[] = [
  {
    urls: [
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
      "stun:stun.cloudflare.com:3478",
    ],
  },
];
const EXPIRY_MARGIN_S = 300;
/** Without relays: asked again this soon. */
const FALLBACK_S = 60;

/** Linux's webview: it must be the one that offers (see call-core). */
export const isGtk = () => window.electron.platform === "linux" && !isMobile;

/** Only where the webview has a screen picker; Android's does not. */
export const canShareScreen = () =>
  !isMobile && Boolean(navigator.mediaDevices?.getDisplayMedia);

let servers: { until: number; list: Promise<RTCIceServer[]> } | null = null;

const loadIceServers = async () => {
  const { data, error } = await messapp.functions.invoke<{
    iceServers?: RTCIceServer | RTCIceServer[];
    ttlSeconds?: number;
  }>("turn-credentials");
  if (error || !data?.iceServers) throw error ?? new Error("No relay servers");
  return {
    list: [...STUN, ...[data.iceServers].flat()],
    ttl: data.ttlSeconds ?? FALLBACK_S + EXPIRY_MARGIN_S,
  };
};

/** Address and relay servers; relays need credentials that run out. */
export const iceServers = async () => {
  // shortcut: no relay on Linux, where any relay address crashes WebKitGTK 2.54 (librice).
  // The other side's relay still works. Drop this once WebKitGTK is fixed.
  if (isGtk()) return STUN;
  if (servers && servers.until > Date.now()) return servers.list;
  const entry = {
    until: Date.now() + FALLBACK_S * 1000,
    list: loadIceServers().then(
      ({ list, ttl }) => {
        entry.until = Date.now() + (ttl - EXPIRY_MARGIN_S) * 1000;
        return list;
      },
      (err) => {
        logger.warn("Calls have no relay servers", err);
        return STUN;
      }
    ),
  };
  servers = entry;
  return entry.list;
};

export const reducesNoise = () => localStorage.getItem(NOISE_OFF_KEY) !== "1";
export const setReducesNoise = (on: boolean) => {
  if (on) localStorage.removeItem(NOISE_OFF_KEY);
  else localStorage.setItem(NOISE_OFF_KEY, "1");
};

const only = async (stream: Promise<MediaStream>) =>
  (await stream).getTracks()[0];

export const openMic = () =>
  only(
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: reducesNoise(),
      },
    })
  );

export const openCamera = (facingMode: "user" | "environment") =>
  only(
    navigator.mediaDevices.getUserMedia({
      video: {
        facingMode,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
    })
  );

export const openScreen = async () => {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 30, max: 30 } },
    // Without this the call itself would echo back. WebKitGTK shares no sound.
    // The DOM types do not know the second one yet.
    audio: isGtk()
      ? false
      : ({
          echoCancellation: false,
          suppressLocalAudioPlayback: false,
        } as MediaTrackConstraints),
  });
  const [video] = stream.getVideoTracks();
  // Text stays readable; frames drop instead.
  if ("contentHint" in video) video.contentHint = "detail";
  return { video, audio: stream.getAudioTracks().at(0) };
};

const SPEAKING_LEVEL = 0.02;
const SPEAKING_HOLD_MS = 500;

/** Says when I start and stop talking. */
export const watchSpeaking = (
  track: MediaStreamTrack,
  onChange: (speaking: boolean) => void
) => {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser);
  void context.resume();
  const samples = new Float32Array(analyser.fftSize);
  let speaking = false;
  let loudAt = 0;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, value) => sum + value * value, 0);
    if (Math.sqrt(power / samples.length) > SPEAKING_LEVEL) loudAt = Date.now();
    const now = Date.now() - loudAt < SPEAKING_HOLD_MS;
    if (now === speaking) return;
    speaking = now;
    onChange(now);
  }, 100);
  return () => {
    clearInterval(timer);
    void context.close();
    if (speaking) onChange(false);
  };
};
