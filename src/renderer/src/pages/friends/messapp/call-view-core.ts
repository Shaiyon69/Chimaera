import type { MessappProfile } from "./api";
import type { CallPeer } from "./call-core";
import type { LinkSignal } from "./call-link";
import type { IncomingCall } from "./call-ring";
import type { CallPlace, CallState } from "./call-session";
import { shownName } from "./profile-merge.js";

/** One device in the call, as the overlay shows it. */
export interface CallPerson {
  id: string;
  /** Absent until loaded. */
  profile?: MessappProfile;
  name: string;
  mine: boolean;
  muted: boolean;
  speaking: boolean;
  sharesScreen: boolean;
}

/** A friend's shared screen, by the key of its `CallMedia`. */
export interface CallScreen {
  key: string;
  name: string;
}

/** The call as the overlay's windows know it: they have their own page, so only plain data. */
export interface CallView {
  active: {
    title: string;
    topic: string;
    phase: CallState["phase"];
    startedAt: number | null;
    muted: boolean;
    deafened: boolean;
    /** Me first. */
    people: CallPerson[];
    /** Those I can watch. */
    screens: CallScreen[];
  } | null;
  ring: {
    id: string;
    caller: string;
    /** The group's name; null in a DM. */
    group: string | null;
    profile: MessappProfile;
    video: boolean;
  } | null;
}

/** How far each side is from the screen's, in CSS pixels. */
export interface Inset {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The friend's screen that stays over the game when the overlay closes. */
export interface ScreenPin {
  key: string;
  inset: Inset;
}

/** The windows that can show a friend's screen, by their labels. */
export type ScreenWindow = "overlay" | "pinned-screen";

export interface HudNote {
  id: number;
  title: string;
  body: string;
  picture: string | null;
}

/** What src-tauri/src/hud.rs keeps for the overlay and the HUD. */
export interface HudView {
  call: CallView | null;
  notes: HudNote[];
  pin: ScreenPin | null;
  /** Whether a window can stay above a game on this desktop. */
  canPin: boolean;
}

/** A button pressed in the overlay, for the page that holds the call. */
export type CallCommand =
  | { type: "mute" | "deafen" | "leave" }
  | { type: "answer"; ring: string; video: boolean }
  | { type: "decline"; ring: string }
  | { type: "join"; place: CallPlace; video: boolean; answering: boolean }
  | { type: "watch"; window: ScreenWindow; key: string }
  /** Without a key when the window is gone (sent by hud.rs). */
  | { type: "unwatch"; window: ScreenWindow; key?: string }
  | { type: "watch_signal"; window: ScreenWindow; signal: LinkSignal };

export const toCallView = (
  call: Pick<
    CallState,
    | "place"
    | "phase"
    | "me"
    | "peers"
    | "media"
    | "speaking"
    | "deafened"
    | "startedAt"
  > | null,
  incoming: IncomingCall | null,
  people: ReadonlyMap<string, MessappProfile>
): CallView | null => {
  if (!call && !incoming) return null;
  const person = (peer: CallPeer, mine: boolean): CallPerson => {
    const profile = people.get(peer.profileId);
    return {
      id: peer.id,
      profile,
      name: profile ? shownName(profile) : "…",
      mine,
      muted: peer.muted,
      speaking: Boolean(call?.speaking.includes(peer.id)),
      sharesScreen: Boolean(peer.tracks.screen),
    };
  };
  const others = call?.peers.map((peer) => person(peer, false)) ?? [];
  return {
    active: call && {
      title: call.place.title,
      topic: call.place.topic,
      phase: call.phase,
      startedAt: call.startedAt,
      muted: call.me.muted,
      deafened: call.deafened,
      people: [person(call.me, true), ...others],
      screens: others.flatMap(({ id, name }) =>
        call.media
          .filter(({ kind, peerId }) => kind === "screen" && peerId === id)
          .map(({ key }) => ({ key, name }))
      ),
    },
    ring: incoming && {
      id: incoming.ring.id,
      caller: incoming.caller,
      group: incoming.place.kind === "group" ? incoming.place.title : null,
      profile: incoming.place.profile,
      video: incoming.ring.video,
    },
  };
};
