import { createClient, type RealtimeChannel } from "@supabase/supabase-js";

import { logger } from "@renderer/logger";

import {
  newestPeers,
  parsePeerNews,
  parsePeers,
  presenceEntries,
  presenceWait,
  toPresence,
  type CallPeer,
} from "./call-core";
import {
  newCallKeys,
  openProof,
  signCall,
  type CallClaim,
} from "./call-proof-core";
import { MESSAPP_PUBLISHABLE_KEY, MESSAPP_URL, messapp } from "./client";

// A second connection: an open chat already holds `room:<id>` on the main one, and a connection
// can join a topic only once.
const calls = createClient(MESSAPP_URL, MESSAPP_PUBLISHABLE_KEY, {
  accessToken: async () =>
    (await messapp.auth.getSession()).data.session?.access_token ?? null,
});

// supabase-js gives a client with `accessToken` its first token only, so without this calls stop
// an hour later, when that one ends.
messapp.auth.onAuthStateChange((_event, session) => {
  if (session) void calls.realtime.setAuth(session.access_token);
});

const DEVICE = crypto.randomUUID();
/** Going from watching a call to joining it keeps the topic open. */
const LINGER_MS = 2000;
const REJOIN_MS = 2000;
const RETRY_MS = 1000;
const LOOKUP_MS = 5000;

interface TopicUser {
  /** First called once the server has said who is there. */
  onPeers: (peers: CallPeer[]) => void;
  onMessage?: (payload: unknown) => void;
  /** I am back after the topic was lost while I was in it; must announce me again. */
  onRejoin?: () => void;
}

interface Topic {
  channel: RealtimeChannel | null;
  users: Set<TopicUser>;
  peers: CallPeer[] | null;
  /** What peers said themselves, which can be newer than their presence. */
  news: Map<string, CallPeer>;
  me: CallPeer | null;
  /** My call id at the server, and the key to sign with once it is there. */
  claim: { id: string; key: Promise<CryptoKey | null> } | null;
  joinedBefore: boolean;
  /** When the last presence calls went out. */
  sent: number[];
  /** Signing takes a moment, so what I send waits in line. */
  out: Promise<unknown>;
  /** The same for what each peer sent. */
  reading: Map<string, Promise<void>>;
  /** The latest look at who is there. */
  look: number;
  pacing?: ReturnType<typeof setTimeout>;
  linger?: ReturnType<typeof setTimeout>;
}

const topics = new Map<string, Topic>();
/** Who the server says each call id is; null when nobody, or when they left. */
const claims = new Map<string, Promise<CallClaim | null>>();
let myKeys: ReturnType<typeof newCallKeys> | undefined;
/** Joining a topic again before its leave went through would be undone by that leave. */
const closing = new Map<string, Promise<unknown>>();

const lookUp = async (name: string, id: string): Promise<CallClaim | null> => {
  const { data, error } = await messapp
    .from("call_peers")
    .select("profile_id, public_key")
    .eq("id", id)
    .eq("topic", name)
    .abortSignal(AbortSignal.timeout(LOOKUP_MS))
    .maybeSingle()
    .overrideTypes<
      { profile_id: string; public_key: string },
      { merge: false }
    >();
  if (error) throw error;
  return data && { profileId: data.profile_id, publicKey: data.public_key };
};

const open = (name: string, payload: unknown) =>
  openProof(name, payload, (id) => {
    const key = `${name} ${id}`;
    const known = claims.get(key);
    if (known) return known;
    const asked = lookUp(name, id);
    claims.set(key, asked);
    // Only an answer is kept.
    asked.catch(() => claims.delete(key));
    return asked;
  });

/** Has the server write down that this call id is mine; tries until I am no longer it. */
const claimId = async (name: string, topic: Topic, id: string) => {
  const { privateKey, publicKey } = await (myKeys ??= newCallKeys());
  while (topic.me?.id === id) {
    const { error } = await messapp.rpc("claim_call_id", {
      call_id: id,
      call_topic: name,
      call_key: publicKey,
    });
    if (!error) return privateKey;
    logger.warn("Failed to claim a call id", error);
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  return null;
};

/** After what is still on its way out: once it is gone, nobody can pass off my old entry as me. */
const releaseId = (topic: Topic) => {
  const { claim } = topic;
  if (!claim) return;
  topic.claim = null;
  topic.out = topic.out
    .then(() => claim.key)
    .then(() => messapp.from("call_peers").delete().eq("id", claim.id))
    .then(({ error }) => {
      if (error) throw error;
    })
    .catch((err) => logger.warn("Failed to release a call id", err));
};

/** `now`: joining can't wait; past the limit the server closes the topic and I join it again. */
const track = async (name: string, topic: Topic, now = false) => {
  clearTimeout(topic.pacing);
  const { me, claim } = topic;
  if (!me || !claim || !topic.channel) return;
  const wait = now ? 0 : presenceWait(topic.sent, Date.now());
  if (wait) {
    topic.pacing = setTimeout(() => void track(name, topic), wait);
    return;
  }
  const key = await claim.key;
  const proof = key && (await signCall(key, name, me.id, toPresence(me)));
  if (!proof || !topic.channel) return;
  if (topic.me !== me) {
    // I changed or left meanwhile; that has its own announcement. Its wait must not hold up
    // joining: until I am announced, a friend I call does not ring.
    if (now && topic.me?.id === me.id) await track(name, topic, true);
    return;
  }
  topic.sent = [...topic.sent.slice(-9), Date.now()];
  const result = await topic.channel.track({ call: 1, ...proof });
  if (result !== "ok") logger.warn("Failed to announce the call", result);
};

const show = (topic: Topic, peers: CallPeer[]) => {
  topic.peers = peers;
  topic.users.forEach((user) => user.onPeers(peers));
};

/** Shows who is there, once each is known to be who they say. */
const readPeers = async (
  name: string,
  topic: Topic,
  channel: RealtimeChannel
) => {
  const look = ++topic.look;
  const isLatest = () => topic.look === look && topic.channel === channel;
  try {
    const entries = presenceEntries(channel.presenceState());
    const opened = await Promise.all(entries.map((entry) => open(name, entry)));
    if (!isLatest()) return;
    show(topic, newestPeers(parsePeers(opened), [...topic.news.values()]));
  } catch (err) {
    // Nobody is left out in silence: a missing peer would look like an empty call.
    logger.warn("Failed to check who is in a call", err);
    setTimeout(() => {
      if (isLatest()) void readPeers(name, topic, channel);
    }, RETRY_MS);
  }
};

const readMessage = async (name: string, topic: Topic, payload: unknown) => {
  const row = await open(name, payload);
  if (!row) return;
  const news = parsePeerNews(row);
  if (news) {
    if (news.rev > (topic.news.get(news.id)?.rev ?? -1)) {
      topic.news.set(news.id, news);
    }
    if (topic.peers) show(topic, newestPeers(topic.peers, [news]));
    return;
  }
  // They never use this id again, so whoever still sends as it is someone else.
  if (row.type === "bye") {
    claims.set(`${name} ${row.from}`, Promise.resolve(null));
  }
  topic.users.forEach((user) => user.onMessage?.(row));
  // Their presence goes away a moment later; until then a new call would find them still here.
  if (row.type === "bye" && topic.peers) {
    topic.news.delete(String(row.from));
    show(
      topic,
      topic.peers.filter((peer) => peer.id !== row.from)
    );
  }
};

const receive = (name: string, topic: Topic, payload: unknown) => {
  const row = payload as Record<string, unknown> | null;
  // From someone who is not in the call and so has no id. Only a direct chat listens to it, where
  // nobody but the friend can send.
  if (row?.type === "decline") {
    topic.users.forEach((user) => user.onMessage?.(payload));
    return;
  }
  const from = String(row?.from);
  const turn = (topic.reading.get(from) ?? Promise.resolve())
    .then(() => readMessage(name, topic, payload))
    .catch((err) => logger.warn("Failed to check a call message", err))
    .finally(() => {
      if (topic.reading.get(from) === turn) topic.reading.delete(from);
    });
  topic.reading.set(from, turn);
};

const connect = async (name: string, topic: Topic) => {
  await closing.get(name);
  if (topics.get(name) !== topic) return;
  const channel = calls.channel(name, {
    config: { private: true, presence: { key: DEVICE } },
  });
  topic.channel = channel;
  channel
    .on(
      "presence",
      { event: "sync" },
      () => void readPeers(name, topic, channel)
    )
    .on("broadcast", { event: "call" }, ({ payload }) =>
      receive(name, topic, payload)
    )
    .subscribe((status, err) => {
      // Also after a lost connection, when the server has forgotten me.
      if (status === "SUBSCRIBED") {
        topic.sent = [];
        if (topic.joinedBefore && topic.me) {
          topic.users.forEach((user) => user.onRejoin?.());
        } else void track(name, topic);
        topic.joinedBefore = true;
      } else if (status !== "CLOSED") logger.warn("Call topic", status, err);
      else if (topics.get(name) === topic && topic.channel === channel) {
        // The server closed it, and the library only joins again after a lost connection.
        logger.warn("The server closed a call topic");
        topic.channel = null;
        setTimeout(() => void connect(name, topic), REJOIN_MS);
      }
    });
};

const close = (name: string, topic: Topic) => {
  topics.delete(name);
  clearTimeout(topic.pacing);
  if (!topic.channel) return;
  const done = calls
    .removeChannel(topic.channel)
    .catch((err) => logger.warn("Failed to leave a call topic", err))
    .finally(() => {
      if (closing.get(name) === done) closing.delete(name);
    });
  closing.set(name, done);
};

/** Listens to a call; `announce` puts me in it. */
export const openTopic = (name: string, user: TopicUser) => {
  const topic: Topic = topics.get(name) ?? {
    channel: null,
    users: new Set(),
    peers: null,
    news: new Map(),
    me: null,
    claim: null,
    joinedBefore: false,
    sent: [],
    out: Promise.resolve(),
    reading: new Map(),
    look: 0,
  };
  clearTimeout(topic.linger);
  topic.users.add(user);
  if (!topics.has(name)) {
    topics.set(name, topic);
    void connect(name, topic);
  } else if (topic.peers) user.onPeers(topic.peers);

  /** Signed while I am in the call. */
  const send = (payload: object) => {
    const { me, claim } = topic;
    topic.out = topic.out
      .then(async () => {
        let message = payload;
        if (me) {
          const key = await claim?.key;
          if (!key) return;
          message = await signCall(key, name, me.id, payload);
        }
        void topic.channel?.send({
          type: "broadcast",
          event: "call",
          payload: message,
        });
      })
      .catch((err) => logger.warn("Failed to send to a call", err));
  };

  return {
    announce: (me: CallPeer | null) => {
      const joining = !topic.me;
      topic.me = me;
      if (topic.claim && topic.claim.id !== me?.id) releaseId(topic);
      if (me) {
        topic.claim ??= { id: me.id, key: claimId(name, topic, me.id) };
        // At once; presence, which tells whoever comes later, may have to wait.
        if (topic.peers) {
          send({ type: "peer", ...toPresence(me) });
        }
        void track(name, topic, joining);
        return;
      }
      clearTimeout(topic.pacing);
      if (!topic.channel) return;
      topic.sent.push(Date.now());
      void topic.channel.untrack();
    },
    send,
    close: () => {
      topic.users.delete(user);
      if (topic.users.size) return;
      topic.linger = setTimeout(() => close(name, topic), LINGER_MS);
    },
  };
};

export type OpenTopic = ReturnType<typeof openTopic>;
