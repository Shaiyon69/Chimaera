import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  callTime,
  linksOf,
  newestPeers,
  parsePeerNews,
  parsePeers,
  parseRing,
  parseSignal,
  presenceEntries,
  presenceWait,
  stillRings,
  toPresence,
  withoutTcp,
  withAddresses,
  udpAddresses,
  udpRelay,
  icePassword,
  type CallPeer,
} from "./call-core.js";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** As it is once its signature was checked. */
const signed = (one: CallPeer) => ({ ...toPresence(one), from: one.id });

const peer = (n: number, over: Partial<CallPeer> = {}): CallPeer => ({
  id: id(n),
  profileId: id(n + 100),
  gtk: false,
  muted: false,
  tracks: { mic: id(n + 200) },
  rev: 0,
  ...over,
});

describe("call links", () => {
  it("gives both sides the same links with exactly one side offering", () => {
    for (const [a, b] of [
      [peer(1), peer(2)],
      [peer(1, { gtk: true }), peer(2)],
      [peer(1), peer(2, { gtk: true })],
      [peer(1, { gtk: true }), peer(2, { gtk: true })],
    ]) {
      const mine = linksOf(a, [b]);
      const theirs = new Map(linksOf(b, [a]).map((link) => [link.key, link]));
      assert.equal(mine.length, 2);
      assert.equal(theirs.size, 2);
      for (const link of mine) {
        const other = theirs.get(link.key);
        assert.notEqual(other, undefined);
        assert.equal(other?.kind, link.kind);
        assert.equal(other?.sending, !link.sending);
        assert.equal(other?.offers, !link.offers);
      }
    }
  });

  it("lets WebKitGTK offer in both directions to anything else", () => {
    const links = linksOf(peer(1, { gtk: true }), [peer(2)]);
    assert.deepEqual(
      links.map((link) => link.offers),
      [true, true]
    );
  });

  it("makes a new link when a camera is turned off and on", () => {
    const before = linksOf(peer(1, { tracks: { camera: id(7) } }), [peer(2)]);
    const after = linksOf(peer(1, { tracks: { camera: id(8) } }), [peer(2)]);
    assert.notEqual(before[0].key, after[0].key);
  });
});

describe("call presence", () => {
  it("keeps newer news over a slow presence, and only for who is there", () => {
    const news = parsePeerNews({
      ...signed(peer(1, { muted: true, rev: 2 })),
      type: "peer",
    });
    assert.ok(news);
    assert.equal(newestPeers([peer(1, { rev: 1 })], [news])[0].muted, true);
    assert.equal(newestPeers([peer(1, { rev: 3 })], [news])[0].muted, false);
    assert.deepEqual(newestPeers([peer(2)], [news]), [peer(2)]);
    assert.equal(parsePeerNews({ type: "bye", from: id(1) }), null);
  });

  it("never makes more than 3 presence calls in any 30 seconds", () => {
    const sent: number[] = [];
    let now = 0;
    for (let i = 0; i < 20; i++) {
      now += presenceWait(sent, now);
      sent.push(now);
      now += 100;
    }
    sent.forEach((at, i) => {
      if (i >= 3) assert.ok(at - sent[i - 3] > 30_000);
    });
  });

  it("reads back what it writes and drops anything else", () => {
    const one = peer(1, { gtk: true, muted: true });
    assert.deepEqual(
      parsePeers(
        presenceEntries({
          a: [signed(peer(1)), signed(one)],
          // MESSAPP's own voice client on the same topic.
          [`${id(3)}:${id(4)}`]: [{ profile_id: id(3) }],
          b: [{ call: 1, id: id(5), profileId: "x" }],
          c: [],
        })
      ),
      [one]
    );
  });

  it("takes nobody's word about another, nor an old entry sent again", () => {
    const now = peer(1, { rev: 4 });
    assert.deepEqual(parsePeers([signed(now), signed(peer(1, { rev: 2 }))]), [
      now,
    ]);
    assert.deepEqual(parsePeers([{ ...signed(peer(2)), from: id(1) }]), []);
  });
});

describe("call signals", () => {
  const signal = {
    type: "offer",
    to: id(1),
    from: id(2),
    key: "k",
    attempt: "a",
    sdp: "v=0",
  };

  it("takes only whole signals meant for me", () => {
    assert.deepEqual(parseSignal(signal, id(1)), signal);
    assert.equal(parseSignal(signal, id(9)), null);
    assert.equal(parseSignal({ ...signal, sdp: undefined }, id(1)), null);
    assert.equal(parseSignal({ ...signal, type: "end" }, id(1)), null);
    assert.equal(parseSignal(null, id(1)), null);
  });
});

describe("ringing", () => {
  const ring = { id: id(1), roomId: id(50), from: id(101), video: false };

  it("reads a ring", () => {
    assert.deepEqual(parseRing(ring), ring);
    assert.equal(parseRing({ ...ring, roomId: "../x" }), null);
  });

  it("stops when the caller leaves or I answer elsewhere", () => {
    assert.equal(stillRings([peer(1)], ring, id(102)), true);
    assert.equal(stillRings([], ring, id(102)), false);
    // The caller left and came back: a new ring says so.
    assert.equal(
      stillRings([peer(3, { profileId: id(101) })], ring, id(102)),
      false
    );
    assert.equal(stillRings([peer(1), peer(2)], ring, id(102)), false);
  });
});

it("writes a call's length", () => {
  assert.equal(callTime(65), "1:05");
  assert.equal(callTime(3700), "1:01:40");
});

describe("withoutTcp", () => {
  it("drops TCP addresses and keeps UDP and relay ones", () => {
    const keep = [
      "m=video 9 UDP/TLS/RTP/SAVPF 96",
      "a=candidate:1 1 UDP 2128 10.0.0.2 50000 typ host",
      "a=candidate:2 1 udp 41 1.2.3.4 50001 typ relay raddr 0.0.0.0 rport 0",
      "a=end-of-candidates",
      "",
    ];
    const tcp = [
      "a=candidate:3 1 TCP 2126 10.0.0.2 9 typ host tcptype active",
      "a=candidate:4 1 tcp 2122 10.0.0.2 40000 typ host tcptype passive",
    ];
    const sdp = [...keep.slice(0, 2), ...tcp, ...keep.slice(2)].join("\r\n");
    assert.equal(withoutTcp(sdp), keep.join("\r\n"));
  });
});

describe("Linux's call path", () => {
  const sdp = [
    "m=audio 9 UDP/TLS/RTP/SAVPF 111",
    "a=ice-pwd:abc+/1",
    "a=candidate:1 1 UDP 2128 10.0.0.2 50000 typ host",
    "a=candidate:2 1 tcp 2126 10.0.0.2 9 typ host tcptype active",
    "a=candidate:3 1 udp 2125 fe80::1 50001 typ host",
    "a=candidate:4 1 udp 41 1.2.3.4 50001 typ relay raddr 0.0.0.0 rport 0",
    "a=end-of-candidates",
    "",
  ].join("\r\n");

  it("reads the addresses and the password", () => {
    assert.deepEqual(udpAddresses(sdp), ["10.0.0.2:50000", "1.2.3.4:50001"]);
    assert.equal(icePassword(sdp), "abc+/1");
  });

  it("adds addresses before the end mark", () => {
    const more = withAddresses(sdp, [
      { address: "5.6.7.8:1000", type: "srflx" },
      { address: "10.0.0.9:1001", type: "host", last: true },
    ]);
    assert.deepEqual(more.split("\r\n").slice(-4), [
      "a=candidate:900 1 udp 1677729535 5.6.7.8 1000 typ srflx raddr 0.0.0.0 rport 0",
      "a=candidate:901 1 udp 16776959 10.0.0.9 1001 typ host",
      "a=end-of-candidates",
      "",
    ]);
    assert.equal(udpAddresses(more).length, 4);
  });

  it("picks the relay reached over UDP", () => {
    const login = { username: "me", credential: "secret" };
    const urls = [
      "turns:relay.test:443?transport=tcp",
      "turn:relay.test:80?transport=tcp",
      "turn:relay.test:3479?transport=udp",
    ];
    assert.deepEqual(
      udpRelay([{ urls: "stun:a.test:1" }, { urls, ...login }]),
      {
        host: "relay.test",
        port: 3479,
        ...login,
      }
    );
    assert.equal(udpRelay([{ urls: "stun:a.test:1" }]), null);
  });
});
