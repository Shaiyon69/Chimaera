/**
 * Calls are a mesh of one-way connections: each thing someone shares goes to each other person
 * over a connection of its own, which is never renegotiated. Linux's WebKitGTK is why: it cannot
 * renegotiate reliably, and with a Chromium peer it connects only when it makes the offer.
 */

export const TRACK_KINDS = ["mic", "camera", "screen", "screen_audio"] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

/** One device in a call, as its presence entry says. */
export interface CallPeer {
  /** New each time someone joins; the same person can be here from two devices. */
  id: string;
  profileId: string;
  /** Runs on WebKitGTK. */
  gtk: boolean;
  muted: boolean;
  /** What it shares: a new id each time something is turned on. */
  tracks: Partial<Record<TrackKind, string>>;
  /** Goes up with each change, to tell news from an old copy. */
  rev: number;
}

/** One track on its way from me to a peer, or from a peer to me. */
export interface CallLink {
  key: string;
  peer: CallPeer;
  kind: TrackKind;
  sending: boolean;
  /** Which side makes the offer; the other waits for it. */
  offers: boolean;
}

export interface CallSignal {
  type: "offer" | "answer";
  to: string;
  from: string;
  key: string;
  /** Tells a retry's answer from a late one. */
  attempt: string;
  sdp: string;
}

export interface CallRing {
  /** The caller's id in the call: they ring more than once. */
  id: string;
  roomId: string;
  from: string;
  video: boolean;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isId = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

export const dmCallTopic = (roomId: string) => `room:${roomId}`;
export const channelCallTopic = (channelId: string) =>
  `voice-media:channel:${channelId}`;

const parsePeer = (entry: unknown): CallPeer | null => {
  const row = entry as Record<string, unknown> | null;
  // `call` also leaves out MESSAPP's own voice clients, which speak another protocol.
  if (row?.call !== 1 || !isId(row.id) || !isId(row.profileId)) return null;
  // Signed by one device, so it can only speak of itself.
  if (row.id !== row.from) return null;
  const shared = (row.tracks ?? {}) as Record<string, unknown>;
  const tracks: CallPeer["tracks"] = {};
  for (const kind of TRACK_KINDS) {
    const track = shared[kind];
    if (isId(track)) tracks[kind] = track;
  }
  return {
    id: row.id,
    profileId: row.profileId,
    gtk: row.gtk === true,
    muted: row.muted === true,
    tracks,
    rev: typeof row.rev === "number" ? row.rev : 0,
  };
};

/** The signed presence entries of a call's topic. */
export const presenceEntries = (state: Record<string, unknown[]>) =>
  Object.values(state)
    .map((entries) => entries.at(-1) as Record<string, unknown> | undefined)
    .filter((entry) => entry?.call === 1);

/** Everyone in a call, in a steady order, from entries whose signature was checked. */
export const parsePeers = (entries: unknown[]): CallPeer[] => {
  const peers = new Map<string, CallPeer>();
  for (const entry of entries) {
    const peer = parsePeer(entry);
    // Someone can send another's old entry again; the newest is the real one.
    if (peer && peer.rev >= (peers.get(peer.id)?.rev ?? 0)) {
      peers.set(peer.id, peer);
    }
  }
  return [...peers.values()].sort((a, b) => a.id.localeCompare(b.id));
};

export const toPresence = (me: CallPeer) => ({ call: 1, ...me });

/** Presence can be slower than the messages between peers: keeps what is newer in `known`. */
export const newestPeers = (peers: CallPeer[], known: CallPeer[]) =>
  peers.map((peer) => {
    const other = known.find(({ id }) => id === peer.id);
    return other && other.rev > peer.rev
      ? { ...peer, muted: other.muted, tracks: other.tracks, rev: other.rev }
      : peer;
  });

/** A peer's own news about itself, or null when the message is something else. */
export const parsePeerNews = (payload: unknown) =>
  (payload as Record<string, unknown> | null)?.type === "peer"
    ? parsePeer(payload)
    : null;

// Realtime closes a topic after 5 presence calls in 30 s; two are left for joining and leaving.
const PRESENCE_CALLS = 3;
const PRESENCE_WINDOW_MS = 31_000;

/** How long to wait before the next presence call, given when the last ones went out. */
export const presenceWait = (sent: number[], now: number) => {
  const oldest = sent.at(-PRESENCE_CALLS);
  return oldest === undefined
    ? 0
    : Math.max(0, oldest + PRESENCE_WINDOW_MS - now);
};

/** Every connection I should have open right now. */
export const linksOf = (me: CallPeer, others: CallPeer[]): CallLink[] => {
  const links: CallLink[] = [];
  for (const peer of others) {
    for (const sending of [true, false]) {
      const [from, to] = sending ? [me, peer] : [peer, me];
      for (const kind of TRACK_KINDS) {
        const track = from.tracks[kind];
        if (!track) continue;
        links.push({
          key: `${from.id}/${track}/${to.id}`,
          peer,
          kind,
          sending,
          offers: me.gtk === peer.gtk ? sending : me.gtk,
        });
      }
    }
  }
  return links;
};

export const parseSignal = (
  payload: unknown,
  myId: string
): CallSignal | null => {
  const row = payload as Record<string, unknown> | null;
  if (row?.to !== myId || !isId(row.from)) return null;
  if (row.type !== "offer" && row.type !== "answer") return null;
  const { type, to, from, key, attempt, sdp } = row;
  if (
    typeof key !== "string" ||
    typeof attempt !== "string" ||
    typeof sdp !== "string"
  ) {
    return null;
  }
  return { type, to, from, key, attempt, sdp } as CallSignal;
};

export const parseRing = (payload: unknown): CallRing | null => {
  const row = payload as Record<string, unknown> | null;
  if (!isId(row?.id) || !isId(row.roomId) || !isId(row.from)) return null;
  const { id, roomId, from } = row;
  return { id, roomId, from, video: row.video === true };
};

/** Whether a ring goes on: its caller still waits and I have not answered on another device. */
export const stillRings = (peers: CallPeer[], ring: CallRing, myId: string) =>
  peers.some((peer) => peer.id === ring.id && peer.profileId === ring.from) &&
  !peers.some((peer) => peer.profileId === myId);

/** 65 → "1:05", 3700 → "1:01:40". */
export const callTime = (seconds: number) => {
  const total = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours
    ? `${hours}:${two(minutes)}:${two(total % 60)}`
    : `${minutes}:${two(total % 60)}`;
};

/** The same description without the addresses reached over TCP. */
export const withoutTcp = (sdp: string) =>
  sdp.replaceAll(/^a=candidate:\S+ \d+ tcp .*\r?\n/gim, "");
