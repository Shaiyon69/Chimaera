import { useSyncExternalStore } from "react";

import { isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import type { MessappProfile } from "./api";
import {
  linksOf,
  parseSignal,
  type CallPeer,
  type TrackKind,
} from "./call-core";
import { openLink, type OpenLink } from "./call-link";
import { logCall } from "./call-log";
import {
  isGtk,
  openCamera,
  openMic,
  openScreen,
  reducesNoise,
  setReducesNoise,
  watchSpeaking,
} from "./call-media";
import { openTopic, type OpenTopic } from "./call-realtime";
import { messapp } from "./client";

// shortcut: everyone sends to everyone, fine up to about 8 people; a media server past that.

export const RING_MS = 30_000;
const RING_AGAIN_MS = 4000;
/** A friend whose connection drops can come back within this. */
const ALONE_MS = 8000;
const JOIN_MS = 15_000;
/** The server forgets a lost connection within this. */
const STALE_MS = 60_000;

export interface CallPlace {
  kind: "dm" | "group" | "channel";
  /** The room's or voice channel's id. */
  id: string;
  topic: string;
  title: string;
  /** Whose picture stands for the call. */
  profile: MessappProfile;
  /** Everyone to ring: the friend, or the group's other members. */
  ring: string[];
}

export interface CallMedia {
  /** The link it comes from, or "me/<kind>". */
  key: string;
  peerId: string;
  kind: TrackKind;
  track: MediaStreamTrack;
}

/** Why a call stopped or something in it failed; the window words it. */
export type CallNotice =
  | "call_declined"
  | "call_unanswered"
  | "call_ended"
  | "call_failed"
  | "call_mic_failed"
  | "call_mic_refused"
  | "call_mic_missing"
  | "call_camera_failed"
  | "call_camera_refused"
  | "call_screen_failed";

export interface CallState {
  place: CallPlace;
  phase: "joining" | "ringing" | "on";
  me: CallPeer;
  /** Everyone else in it. */
  peers: CallPeer[];
  media: CallMedia[];
  speaking: string[];
  deafened: boolean;
  reducesNoise: boolean;
  /** When the first person was there with me. */
  startedAt: number | null;
}

interface Session {
  state: CallState;
  topic: OpenTopic;
  links: Map<string, OpenLink>;
  /** Signals that came before the presence that explains them. */
  early: Map<string, unknown>;
  facing: "user" | "environment";
  /** Kinds being turned on, so a double press does not open two. */
  opening: Set<TrackKind>;
  /** I answer or join a call that is on, so nobody is to be rung. */
  answering: boolean;
  /** It was started as a video call; my camera may still be opening while it rings. */
  video: boolean;
  /** When I began to ring them; not set in a call I only joined. */
  rangAt?: number;
  /** The ids of everyone who was in it with me. */
  met: Set<string>;
  /** When the friend hung up, though an entry of theirs was still here. */
  saidByeAt?: number;
  /** Whether I was muted when I turned the sound off. */
  mutedBefore: boolean;
  /** The system ended my microphone while the page was hidden, and I was not muted. */
  micTaken?: boolean;
  ringing?: ReturnType<typeof setInterval>;
  ending?: ReturnType<typeof setTimeout>;
  /** Settles once the server was asked to ring closed phones too. */
  phones?: Promise<string>;
  stopMeter?: () => void;
}

let session: Session | null = null;
const listeners = new Set<() => void>();
const noticeListeners = new Set<(notice: CallNotice) => void>();

const emit = () => listeners.forEach((listener) => listener());
export const notify = (notice: CallNotice) =>
  noticeListeners.forEach((listener) => listener(notice));

const update = (call: Session, change: Partial<CallState>) => {
  call.state = { ...call.state, ...change };
  if (session === call) emit();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const getCall = () => session?.state ?? null;
export const useCall = () => useSyncExternalStore(subscribe, getCall);

export const onCallNotice = (listener: (notice: CallNotice) => void) => {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
};

const announce = (call: Session, change: Partial<CallPeer>) => {
  update(call, {
    me: { ...call.state.me, ...change, rev: call.state.me.rev + 1 },
  });
  call.topic.announce(call.state.me);
};

const myMedia = (call: Session, kind: TrackKind) =>
  call.state.media.find((item) => item.key === `me/${kind}`);

const takeSignal = (call: Session, to: string, payload: unknown) => {
  const signal = parseSignal(payload, to);
  if (!signal) return;
  const link = call.links.get(signal.key);
  if (link) {
    if (link.link.peer.id === signal.from) link.receive(signal);
  } else if (call.early.size < 100) call.early.set(signal.key, signal);
};

/** Opens and closes connections until they match who shares what. */
const syncLinks = (call: Session) => {
  const { me, peers } = call.state;
  const wanted = new Map(linksOf(me, peers).map((link) => [link.key, link]));
  for (const [key, open] of call.links) {
    if (wanted.has(key)) continue;
    open.close();
    call.links.delete(key);
  }
  const media = call.state.media.filter(
    ({ key }) => key.startsWith("me/") || wanted.has(key)
  );
  if (media.length !== call.state.media.length) update(call, { media });

  for (const [key, link] of wanted) {
    if (call.links.has(key)) continue;
    call.links.set(
      key,
      openLink(link, {
        track: link.sending ? myMedia(call, link.kind)?.track : undefined,
        send: (signal) =>
          call.topic.send({ ...signal, from: me.id, to: link.peer.id }),
        onTrack: (track) =>
          update(call, {
            media: [
              ...call.state.media.filter((item) => item.key !== key),
              { key, peerId: link.peer.id, kind: link.kind, track },
            ],
          }),
      })
    );
    const early = call.early.get(key);
    call.early.delete(key);
    if (early) takeSignal(call, me.id, early);
  }
};

const publish = (call: Session, kind: TrackKind, track: MediaStreamTrack) => {
  unpublish(call, kind);
  // The device was unplugged, or sharing was stopped from the system's own bar.
  track.addEventListener("ended", () => {
    if (session === call && myMedia(call, kind)?.track === track) {
      if (kind === "mic" && document.hidden) {
        call.micTaken = !call.state.me.muted;
      }
      drop(call, kind);
    }
  });
  update(call, {
    media: [
      ...call.state.media,
      { key: `me/${kind}`, peerId: call.state.me.id, kind, track },
    ],
  });
  if (kind === "mic") {
    track.enabled = !call.state.me.muted;
    call.stopMeter = watchSpeaking(track, (on) => {
      hearSpeaking(call, call.state.me.id, on);
      call.topic.send({ type: "speaking", from: call.state.me.id, on });
    });
  }
  announce(call, {
    tracks: { ...call.state.me.tracks, [kind]: crypto.randomUUID() },
  });
  syncLinks(call);
};

const unpublish = (call: Session, kind: TrackKind) => {
  const item = myMedia(call, kind);
  if (!item) return;
  item.track.stop();
  if (kind === "mic") call.stopMeter?.();
  const tracks = { ...call.state.me.tracks };
  delete tracks[kind];
  update(call, {
    media: call.state.media.filter((other) => other !== item),
    me: { ...call.state.me, tracks },
  });
};

/** Turns something off for everyone. */
const drop = (call: Session, kind: TrackKind) => {
  unpublish(call, kind);
  if (kind === "screen") unpublish(call, "screen_audio");
  if (kind === "mic") announce(call, { muted: true });
  else announce(call, {});
  syncLinks(call);
};

const hearSpeaking = (call: Session, id: string, on: boolean) => {
  const others = call.state.speaking.filter((other) => other !== id);
  update(call, { speaking: on ? [...others, id] : others });
};

/** A browser asks for each device, so the website can say what to do about it. */
const whyFailed = (
  kind: TrackKind,
  err: unknown,
  failure: CallNotice
): CallNotice => {
  const name = isWebsite && err instanceof DOMException && err.name;
  if (name === "NotAllowedError") {
    if (kind === "mic") return "call_mic_refused";
    if (kind === "camera") return "call_camera_refused";
  }
  if (name === "NotFoundError" && kind === "mic") return "call_mic_missing";
  return failure;
};

/** Opens a device and shares it, unless the call ended or it failed meanwhile. */
const turnOn = async (
  call: Session,
  kind: TrackKind,
  open: () => Promise<MediaStreamTrack>,
  failure: CallNotice
) => {
  if (call.opening.has(kind)) return false;
  call.opening.add(kind);
  try {
    const track = await open();
    if (session !== call) {
      track.stop();
      return false;
    }
    publish(call, kind, track);
    return true;
  } catch (err) {
    logger.warn("Failed to turn on", kind, err);
    if (session === call) notify(whyFailed(kind, err, failure));
    return false;
  } finally {
    call.opening.delete(kind);
  }
};

const turnOnMic = (call: Session) =>
  turnOn(call, "mic", openMic, "call_mic_failed");
const turnOnCamera = (call: Session) =>
  turnOn(call, "camera", () => openCamera(call.facing), "call_camera_failed");

/** Rings on someone's own topic; only they can hear it. */
const ring = async (call: Session) => {
  const { place, me } = call.state;
  const payload = {
    id: me.id,
    roomId: place.id,
    from: me.profileId,
    video: call.video,
  };
  await Promise.all(
    place.ring.map(async (profileId) => {
      const channel = messapp.channel(`call:${profileId}`, {
        config: { private: true },
      });
      try {
        await channel.httpSend("ring", payload);
      } catch (err) {
        logger.warn("Failed to ring", err);
      } finally {
        void messapp.removeChannel(channel);
      }
    })
  );
};

const stopRinging = (call: Session) => {
  clearInterval(call.ringing);
  call.ringing = undefined;
};

const tellPhones = async (name: string, args: Record<string, unknown>) => {
  const { error } = await messapp.rpc(name, args);
  if (error) logger.warn("Failed to reach the phones", error);
};

/** A closed app hears no ring, so the server also pushes the call to phones. */
const ringPhones = (call: Session) => {
  const { place, me } = call.state;
  call.phones = tellPhones("ring_phones", {
    target_room_id: place.id,
    call_id: me.id,
    is_video: call.video,
  }).then(() => me.id);
};

const quietPhones = (call: Session, missed: boolean) => {
  const { phones } = call;
  call.phones = undefined;
  // After the ring, or it could arrive first and stop nothing. By its id: mine may be new by now.
  void phones?.then((call_id) =>
    tellPhones("stop_ringing_phones", { call_id, missed })
  );
};

const startRinging = (call: Session) => {
  call.rangAt = Date.now();
  const giveUpAt = call.rangAt + RING_MS;
  update(call, { phase: "ringing" });
  void ring(call);
  ringPhones(call);
  // Again for an app that is just opening.
  call.ringing = setInterval(() => {
    if (Date.now() < giveUpAt) return void ring(call);
    stopRinging(call);
    // A group call stays open for whoever comes later. Its phones stopped by themselves.
    if (call.state.place.kind === "group") update(call, { phase: "on" });
    else end(call, "call_unanswered");
  }, RING_AGAIN_MS);
};

const onPeers = (call: Session, everyone: CallPeer[]) => {
  if (session !== call) return;
  const { me, place, phase, peers: before } = call.state;
  const peers = everyone.filter((peer) => peer.profileId !== me.profileId);
  const here = new Set([me.id, ...peers.map((peer) => peer.id)]);
  update(call, {
    peers,
    speaking: call.state.speaking.filter((id) => here.has(id)),
  });
  peers.forEach((peer) => call.met.add(peer.id));
  if (peers.length) {
    if (phase === "ringing") call.topic.send({ type: "rang", from: me.id });
    stopRinging(call);
    // In a group the others may still come; their phones ring on.
    if (place.kind === "dm") quietPhones(call, false);
    clearTimeout(call.ending);
    call.ending = undefined;
    update(call, {
      phase: "on",
      startedAt: call.state.startedAt ?? Date.now(),
    });
  } else if (phase === "joining") {
    // They hung up while I was coming.
    if (call.answering) return end(call, "call_ended");
    if (place.ring.length) startRinging(call);
    else update(call, { phase: "on" });
  } else if (place.kind === "dm" && before.length) {
    // Longer ago, that entry was another device of theirs, which may come back.
    const hungUp = Date.now() - (call.saidByeAt ?? 0) < STALE_MS;
    call.ending = setTimeout(
      () => end(call, "call_ended"),
      hungUp ? 0 : ALONE_MS
    );
  }
  syncLinks(call);
};

const onMessage = (call: Session, payload: unknown) => {
  const { me, place, phase, peers } = call.state;
  const row = payload as Record<string, unknown> | null;
  if (row?.type === "speaking") {
    if (peers.some((peer) => peer.id === row.from)) {
      hearSpeaking(call, row.from as string, row.on === true);
    }
  } else if (row?.type === "decline") {
    if (
      phase === "ringing" &&
      place.kind === "dm" &&
      place.ring.includes(row.from as string)
    ) {
      end(call, "call_declined");
    }
  } else if (row?.type === "rang") {
    // We rang each other at once; only one of us writes the call into the chat.
    if (place.kind === "dm" && place.ring[0] < me.profileId) {
      call.rangAt = undefined;
    }
  } else if (row?.type === "bye") {
    // Their presence can go away before or after this.
    if (place.kind !== "dm" || !call.met.has(String(row.from))) return;
    // They may still be here on another device.
    if (peers.every((peer) => peer.id === row.from)) end(call, "call_ended");
    else call.saidByeAt = Date.now();
  } else takeSignal(call, me.id, payload);
};

/**
 * The others may have seen me leave and closed their side. A new id makes everyone open all
 * connections again; while ringing there are none, and the ring goes by the old id.
 */
const comeBack = (call: Session) => {
  if (call.state.phase !== "on") return announce(call, {});
  const id = crypto.randomUUID();
  update(call, {
    media: call.state.media.map((item) =>
      item.key.startsWith("me/") ? { ...item, peerId: id } : item
    ),
  });
  announce(call, { id });
  syncLinks(call);
};

const end = (call: Session, notice?: CallNotice) => {
  if (session !== call) return;
  const { place, phase, me, peers, startedAt } = call.state;
  session = null;
  stopRinging(call);
  clearTimeout(call.ending);
  call.stopMeter?.();
  call.links.forEach((link) => link.close());
  call.state.media.forEach(({ key, track }) => {
    if (key.startsWith("me/")) track.stop();
  });
  call.topic.send({ type: "bye", from: me.id });
  call.topic.announce(null);
  call.topic.close();
  emit();
  if (notice) notify(notice);
  // They may have been offline and never heard it, so only this side knows. A decline was seen.
  const missed =
    phase === "ringing" && place.kind === "dm" && notice !== "call_declined";
  // A group's phones ring on after the first one joins, but not for an empty call.
  if (phase === "ringing" || !peers.length) quietPhones(call, missed);
  if (missed) {
    void messapp
      .rpc("record_missed_call", {
        target_room_id: place.id,
        is_video: call.video,
      })
      .then(({ error }) => {
        if (error) logger.warn("Failed to record a missed call", error);
      });
  }
  if (place.kind === "dm" && call.rangAt) {
    void logCall({
      roomId: place.id,
      userId: me.profileId,
      friendId: place.ring[0],
      video: call.video,
      at: call.rangAt,
      seconds: startedAt && Math.round((Date.now() - startedAt) / 1000),
    });
  }
};

export const leaveCall = () => {
  if (session) end(session);
};

/** Starts a call, or joins the one that is on. */
export const joinCall = async (
  place: CallPlace,
  userId: string,
  video: boolean,
  answering = false
) => {
  if (session?.state.place.topic === place.topic) return;
  leaveCall();
  const me: CallPeer = {
    id: crypto.randomUUID(),
    profileId: userId,
    gtk: isGtk(),
    muted: false,
    tracks: {},
    rev: 0,
  };
  // Who is there can be known before the topic is returned.
  const waiting: OpenTopic = {
    announce: () => {},
    send: () => {},
    close: () => {},
  };
  const call: Session = {
    state: {
      place,
      phase: "joining",
      me,
      peers: [],
      media: [],
      speaking: [],
      deafened: false,
      reducesNoise: reducesNoise(),
      startedAt: null,
    },
    topic: waiting,
    links: new Map(),
    early: new Map(),
    facing: "user",
    opening: new Set(),
    answering,
    video,
    met: new Set(),
    mutedBefore: false,
  };
  session = call;
  emit();
  // Before the microphone, which can take a second to open: it joins the call when it is there.
  call.topic = openTopic(place.topic, {
    onPeers: (peers) => onPeers(call, peers),
    onMessage: (payload) => {
      if (session === call) onMessage(call, payload);
    },
    onRejoin: () => {
      if (session === call) comeBack(call);
    },
  });
  // That may have ended the call already.
  if (session !== call) return call.topic.close();
  call.topic.announce(call.state.me);
  setTimeout(() => {
    if (call.state.phase === "joining") end(call, "call_failed");
  }, JOIN_MS);
  // One after the other, or Android asks only for the first.
  if (!(await turnOnMic(call)) && session === call && !myMedia(call, "mic")) {
    announce(call, { muted: true });
  }
  if (video && session === call) await turnOnCamera(call);
};

const hasMic = (call: Session) =>
  Boolean(myMedia(call, "mic")) || call.opening.has("mic");

const setMuted = (call: Session, muted: boolean) => {
  const mic = myMedia(call, "mic");
  if (mic) mic.track.enabled = !muted;
  call.micTaken = false;
  announce(call, { muted });
};

/** For when the page is back: opens the microphone again if the system ended it meanwhile. */
export const reopenMic = async () => {
  const call = session;
  if (!call) return;
  // The page can be back before it hears that the track ended.
  const ended =
    !call.state.me.muted && myMedia(call, "mic")?.track.readyState === "ended";
  if (!call.micTaken && !ended) return;
  if ((await turnOnMic(call)) && session === call) setMuted(call, false);
};

export const toggleMute = async () => {
  const call = session;
  if (!call) return;
  const muted = !call.state.me.muted;
  // Talking again while hearing nobody makes no sense.
  if (!muted) update(call, { deafened: false });
  // It was refused or unplugged before. One that is still opening reads `muted` when it is there.
  if (!muted && !hasMic(call) && !(await turnOnMic(call))) return;
  if (session === call) setMuted(call, muted);
};

export const toggleDeafen = () => {
  if (!session) return;
  const deafened = !session.state.deafened;
  if (deafened) session.mutedBefore = session.state.me.muted;
  update(session, { deafened });
  setMuted(session, deafened || session.mutedBefore || !hasMic(session));
};

export const toggleCamera = async () => {
  if (!session) return;
  if (myMedia(session, "camera")) drop(session, "camera");
  else await turnOnCamera(session);
};

export const flipCamera = async () => {
  const call = session;
  if (!call || call.opening.has("camera")) return;
  call.facing = call.facing === "user" ? "environment" : "user";
  // A phone opens one camera at a time.
  drop(call, "camera");
  await turnOnCamera(call);
};

/** The notice is what a phone's notification says while it shares. */
export const toggleScreen = async (notice: string) => {
  const call = session;
  if (!call) return;
  if (myMedia(call, "screen")) return drop(call, "screen");
  let sound: MediaStreamTrack | undefined;
  const shared = await turnOn(
    call,
    "screen",
    async () => {
      const { video, audio } = await openScreen(notice);
      sound = audio;
      return video;
    },
    "call_screen_failed"
  );
  if (!sound) return;
  if (shared && myMedia(call, "screen")) publish(call, "screen_audio", sound);
  else sound.stop();
};

/** Browsers read this only when the microphone opens, so it opens again. */
export const toggleNoise = async () => {
  const call = session;
  if (!call || call.opening.has("mic")) return;
  setReducesNoise(!reducesNoise());
  update(call, { reducesNoise: reducesNoise() });
  if (myMedia(call, "mic")) await turnOnMic(call);
};
