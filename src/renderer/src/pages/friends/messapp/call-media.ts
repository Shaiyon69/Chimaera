import { isAndroidApp, isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import { cleanMic, type NoiseModel } from "./clean-mic";
import { messapp } from "./client";
import { canSharePhoneScreen, openPhoneScreen } from "./phone-screen";
import { fromBase64Pcm, nextStart } from "./screen-sound-core";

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
export const isGtk = () =>
  !isWebsite && !isAndroidApp && window.electron.platform === "linux";

/** Android's webview has no screen picker, so the app captures the screen there. */
export const canShareScreen = () =>
  isAndroidApp
    ? canSharePhoneScreen()
    : Boolean(navigator.mediaDevices?.getDisplayMedia);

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

/** For the webview. Any relay address crashes WebKitGTK 2.54, which has call-path.ts instead. */
export const iceServers = async () => (isGtk() ? STUN : relayServers());

/** Address and relay servers; relays need credentials that run out. */
export const relayServers = async () => {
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

const openRawMic = (noiseSuppression: boolean) =>
  only(
    navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression,
      },
    })
  );

/** The website downloads the model. Without one, its browser reduces the noise. */
let webModel: NoiseModel | undefined;
export const setWebNoiseModel = (model: NoiseModel) => {
  webModel = model;
};

export const openMic = async () => {
  if (!reducesNoise()) return openRawMic(false);
  if (isWebsite && !webModel) return openRawMic(true);
  try {
    // Two noise filters in a row hurt the voice.
    return await cleanMic(() => openRawMic(false), webModel);
  } catch (err) {
    // I said no; asking again changes nothing.
    if (err instanceof DOMException && err.name === "NotAllowedError")
      throw err;
    logger.warn("The browser reduces noise instead", err);
    return openRawMic(true);
  }
};

/** Names of cameras that carry a shared screen on Linux start with this (linux_share.rs). */
const SCREEN_CAMERA = "ChimaeraScreen";
const SCREEN_CAMERA_TRIES = 10;

/** Opens the shared screen of this name, or else a real camera, whichever the webview offers. */
export const openVideo = async (
  screen: string | null,
  video: MediaTrackConstraints
) => {
  const { mediaDevices } = navigator;
  const fits = (label: string) =>
    screen ? label === screen : !label.startsWith(SCREEN_CAMERA);
  const find = async () =>
    (await mediaDevices.enumerateDevices()).find(
      ({ kind, label }) => kind === "videoinput" && label && fits(label)
    );
  // A share need not turn the real camera on when the names are known already.
  let other = screen ? await find() : undefined;
  if (!other) {
    try {
      const track = await only(mediaDevices.getUserMedia({ video }));
      if (fits(track.label)) return track;
      track.stop();
    } catch (err) {
      // Another program may hold the real camera, which a share does not need.
      if (!screen) throw err;
      logger.warn("The camera did not open before the share", err);
    }
    // Names are hidden until a camera was opened once.
    other = await find();
  }
  if (!other) throw new DOMException("No such camera", "NotFoundError");
  return only(
    mediaDevices.getUserMedia({
      video: { ...video, deviceId: { exact: other.deviceId } },
    })
  );
};

export const openCamera = (facingMode: "user" | "environment") =>
  openVideo(null, {
    facingMode,
    width: { ideal: 1280 },
    height: { ideal: 720 },
    // No maximum: WebKitGTK then refuses a camera that only does 30.
    frameRate: { ideal: 24 },
  });

const openScreenCamera = async (name: string) => {
  for (let tries = 1; ; tries++) {
    try {
      return await openVideo(name, {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      });
    } catch (err) {
      // The webview hears of the new camera a moment later.
      if (tries === SCREEN_CAMERA_TRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
};

/** What the other apps play, as a track. */
const openScreenSound = (
  listen: (play: (samples: string) => void) => () => void
) => {
  const context = new AudioContext({ sampleRate: 48_000 });
  const out = context.createMediaStreamDestination();
  void context.resume();
  let next = 0;
  const unlisten = listen((samples) => {
    const start = nextStart(next, context.currentTime);
    if (start === null) return;
    const [left, right] = fromBase64Pcm(samples);
    if (!left.length) return;
    const buffer = context.createBuffer(2, left.length, 48_000);
    buffer.copyToChannel(left, 0);
    buffer.copyToChannel(right, 1);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(out);
    source.start(start);
    next = start + buffer.duration;
  });
  const [track] = out.stream.getAudioTracks();
  const stop = track.stop.bind(track);
  track.stop = () => {
    stop();
    unlisten();
    if (context.state !== "closed") void context.close();
  };
  return track;
};

/** Null where the webview has to do it itself. */
const openLinuxScreen = async () => {
  const name = await window.electron.startScreenShare();
  if (!name) return null;
  const audio = openScreenSound(window.electron.onScreenSound);
  let video: MediaStreamTrack | undefined;
  let ended = false;
  const unlisten = window.electron.onScreenShareEnded(() => {
    ended = true;
    video?.dispatchEvent(new Event("ended"));
  });
  try {
    video = await openScreenCamera(name);
    if (ended) {
      video.stop();
      throw new Error("The share ended before it opened");
    }
    const stop = video.stop.bind(video);
    video.stop = () => {
      stop();
      unlisten();
      window.electron
        .stopScreenShare(name)
        .catch((err) => logger.error("Failed to stop the screen share", err));
    };
    return { video, audio };
  } catch (err) {
    audio.stop();
    unlisten();
    await window.electron.stopScreenShare(name);
    throw err;
  }
};

export const openScreen = async (notice: string) => {
  if (isAndroidApp) return openPhoneScreen(notice, openScreenSound);
  const shared = isGtk() && (await openLinuxScreen());
  if (shared) return shared;
  // A browser that cannot leave the call out of the computer's sound offers only a tab's sound.
  const leavesCallOut =
    "restrictOwnAudio" in navigator.mediaDevices.getSupportedConstraints();
  const web = isWebsite && !leavesCallOut && { systemAudio: "exclude" };
  const stream = await navigator.mediaDevices.getDisplayMedia({
    ...web,
    video: { frameRate: { ideal: 30, max: 30 } },
    // Without this the call itself would echo back. WebKitGTK shares no sound.
    // The DOM types do not know the last two yet.
    audio: isGtk()
      ? false
      : ({
          echoCancellation: false,
          suppressLocalAudioPlayback: false,
          ...(isWebsite && leavesCallOut && { restrictOwnAudio: true }),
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
  const resume = () => void context.resume();
  resume();
  // A phone stops it while the page is away.
  document.addEventListener("visibilitychange", resume);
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
    document.removeEventListener("visibilitychange", resume);
    void context.close();
    if (speaking) onChange(false);
  };
};
