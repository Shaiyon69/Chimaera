import { createClient, type RealtimeChannel } from "@supabase/supabase-js";

import { logger } from "@renderer/logger";

import {
  newestPeers,
  parsePeerNews,
  parsePeers,
  presenceWait,
  toPresence,
  type CallPeer,
} from "./call-core";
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
  me: CallPeer | null;
  joinedBefore: boolean;
  /** When the last presence calls went out. */
  sent: number[];
  pacing?: ReturnType<typeof setTimeout>;
  linger?: ReturnType<typeof setTimeout>;
}

const topics = new Map<string, Topic>();
/** Joining a topic again before its leave went through would be undone by that leave. */
const closing = new Map<string, Promise<unknown>>();

/** `now`: joining can't wait; past the limit the server closes the topic and I join it again. */
const track = async (topic: Topic, now = false) => {
  clearTimeout(topic.pacing);
  if (!topic.me || !topic.channel) return;
  const wait = now ? 0 : presenceWait(topic.sent, Date.now());
  if (wait) {
    topic.pacing = setTimeout(() => void track(topic), wait);
    return;
  }
  topic.sent = [...topic.sent.slice(-9), Date.now()];
  const result = await topic.channel.track(toPresence(topic.me));
  if (result !== "ok") logger.warn("Failed to announce the call", result);
};

const show = (topic: Topic, peers: CallPeer[]) => {
  topic.peers = peers;
  topic.users.forEach((user) => user.onPeers(peers));
};

const connect = async (name: string, topic: Topic) => {
  await closing.get(name);
  if (topics.get(name) !== topic) return;
  const channel = calls.channel(name, {
    config: { private: true, presence: { key: DEVICE } },
  });
  topic.channel = channel;
  channel
    .on("presence", { event: "sync" }, () =>
      show(
        topic,
        newestPeers(parsePeers(channel.presenceState()), topic.peers ?? [])
      )
    )
    .on("broadcast", { event: "call" }, ({ payload }) => {
      const news = parsePeerNews(payload);
      if (news) show(topic, newestPeers(topic.peers ?? [], [news]));
      else topic.users.forEach((user) => user.onMessage?.(payload));
    })
    .subscribe((status, err) => {
      // Also after a lost connection, when the server has forgotten me.
      if (status === "SUBSCRIBED") {
        topic.sent = [];
        if (topic.joinedBefore && topic.me) {
          topic.users.forEach((user) => user.onRejoin?.());
        } else void track(topic);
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
    me: null,
    joinedBefore: false,
    sent: [],
  };
  clearTimeout(topic.linger);
  topic.users.add(user);
  if (!topics.has(name)) {
    topics.set(name, topic);
    void connect(name, topic);
  } else if (topic.peers) user.onPeers(topic.peers);

  const send = (payload: object) =>
    void topic.channel?.send({ type: "broadcast", event: "call", payload });

  return {
    announce: (me: CallPeer | null) => {
      const joining = !topic.me;
      topic.me = me;
      if (me) {
        // At once; presence, which tells whoever comes later, may have to wait.
        if (topic.peers) {
          send({ type: "peer", ...toPresence(me) });
        }
        void track(topic, joining);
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
