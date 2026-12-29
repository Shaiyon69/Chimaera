import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatLine } from "./e2ee-lines.js";
import {
  accessRows,
  allowedKeys,
  byRankThenName,
  canManage,
  canModerate,
  channelFilePath,
  channelSections,
  cleanPollOptions,
  firstTextChannel,
  isChannelUnread,
  isPrivate,
  isThreadGone,
  nextPollChoice,
  nextPosition,
  outranks,
  parseChannelEvent,
  parseInviteCode,
  refreshLines,
  serverErrorKey,
  samePoll,
  tallyPoll,
  toChannelLine,
  usableInvites,
  withActivity,
  withMyVotes,
  type ServerCategory,
  type ServerChannel,
  type ServerRank,
} from "./servers-core.js";

const channel = (
  id: string,
  position: number | null,
  category: ServerCategory = {
    id: "c1",
    name: "General",
    position: 0,
    access: [],
  }
): ServerChannel => ({
  id,
  type: "text",
  serverId: "s1",
  name: id,
  topic: null,
  position,
  lastMessageAt: "2026-12-24T10:00:00+00:00",
  access: null,
  category,
});

test("channels group by category, in server order, unplaced ones last", () => {
  const games = { id: "c2", name: "Games", position: 1, access: [] };
  const sections = channelSections(
    [
      channel("zelda", 0, games),
      channel("late", null),
      channel("second", 1),
      channel("first", 0),
      { ...channel("other", 0), serverId: "s2" },
    ],
    "s1"
  );
  assert.deepEqual(
    sections.map((s) => [s.name, s.channels.map((c) => c.name)]),
    [
      ["General", ["first", "second", "late"]],
      ["Games", ["zelda"]],
    ]
  );
});

test("a joined server opens on the first text channel in its own order", () => {
  const voice = { ...channel("voice", 0), type: "voice" as const };
  const channels = [channel("second", 2), voice, channel("first", 1)];
  assert.equal(firstTextChannel(channels, "s1")?.name, "first");
  assert.equal(firstTextChannel(channels, "s2"), undefined);
});

test("empty categories show only when asked for, and new items go last", () => {
  const empty = { id: "c9", name: "Empty", position: 4, access: [] };
  const sections = channelSections([channel("a", 0)], "s1", [
    empty,
    { id: "c1", name: "General", position: 0, access: [] },
  ]);
  assert.deepEqual(
    sections.map((s) => [s.name, s.channels.length]),
    [
      ["General", 1],
      ["Empty", 0],
    ]
  );
  assert.equal(nextPosition(sections), 5);
  assert.equal(nextPosition([]), 0);
  assert.equal(nextPosition([{ position: null }]), 0);
});

test("each rank acts only on the ranks below it", () => {
  const ranks: ServerRank[] = ["owner", "admin", "moderator", "member"];
  const reach = (mine: ServerRank) => ranks.filter((r) => outranks(mine, r));
  assert.deepEqual(reach("owner"), ["admin", "moderator", "member"]);
  assert.deepEqual(reach("admin"), ["moderator", "member"]);
  assert.deepEqual(reach("moderator"), ["member"]);
  assert.deepEqual(reach("member"), []);
  assert.deepEqual(ranks.filter(canManage), ["owner", "admin"]);
  assert.deepEqual(ranks.filter(canModerate), ["owner", "admin", "moderator"]);
});

test("members list by rank, then name", () => {
  const people: { rank: ServerRank; name: string }[] = [
    { rank: "member", name: "Bea" },
    { rank: "member", name: "Al" },
    { rank: "owner", name: "Zed" },
  ];
  assert.deepEqual(
    people.sort(byRankThenName).map((p) => p.name),
    ["Zed", "Al", "Bea"]
  );
});

test("a channel is unread past its read mark, or past joining when never opened", () => {
  const joined = "2026-12-24T09:00:00+00:00";
  const at = channel("a", 0);
  assert.equal(isChannelUnread(at, undefined, joined), true);
  assert.equal(isChannelUnread(at, undefined, "2026-12-24T11:00:00Z"), false);
  // The same moment written another way.
  assert.equal(isChannelUnread(at, "2026-12-24T10:00:00Z", joined), false);
  assert.equal(isChannelUnread(at, "2026-12-24T09:59:59Z", joined), true);
  assert.equal(
    isChannelUnread({ ...at, lastMessageAt: null }, undefined, joined),
    false
  );
});

test("a message heard while the list loaded still counts, an older one doesn't", () => {
  const times = (at: string) =>
    withActivity([channel("a", 0), channel("b", 1)], new Map([["a", at]])).map(
      (c) => c.lastMessageAt
    );
  const fetched = "2026-12-24T10:00:00+00:00";
  assert.deepEqual(times("2026-12-24T10:05:00Z"), [
    "2026-12-24T10:05:00Z",
    fetched,
  ]);
  assert.deepEqual(times("2026-12-24T09:05:00Z"), [fetched, fetched]);
  assert.equal(
    withActivity(
      [{ ...channel("a", 0), lastMessageAt: null }],
      new Map([["a", fetched]])
    )[0].lastMessageAt,
    fetched
  );
});

test("an invite is read from a link or a bare code", () => {
  assert.equal(parseInviteCode(" ab12cd34ef56 "), "AB12CD34EF56");
  assert.equal(
    parseInviteCode("messapp://invite/AB12CD34EF56"),
    "AB12CD34EF56"
  );
  assert.equal(
    parseInviteCode("join https://chat.example/invite/ab12cd34ef56?x=1"),
    "AB12CD34EF56"
  );
  assert.equal(parseInviteCode("abc"), null);
  assert.equal(parseInviteCode("not a code"), null);
  assert.equal(parseInviteCode(""), null);
});

test("an invite with uses and time left is reused", () => {
  const now = Date.parse("2026-12-24T10:00:00Z");
  const invite = (
    code: string,
    uses_left: number | null,
    expires_at: string | null
  ) => ({ code, uses_left, expires_at });
  assert.equal(
    usableInvites(
      [
        invite("USED", 0, null),
        invite("OLD", 5, "2026-12-24T09:00:00Z"),
        invite("GOOD", null, "2026-12-25T09:00:00Z"),
      ],
      now
    )
      .map((i) => i.code)
      .join(),
    "GOOD"
  );
});

test("only known refusals get their own text", () => {
  assert.equal(
    serverErrorKey(new Error("Invalid invite")),
    "invite_error_invalid"
  );
  assert.equal(
    serverErrorKey(new Error("invite exhausted")),
    "invite_error_expired"
  );
  assert.equal(
    serverErrorKey(new Error("member not found or protected")),
    "server_error_refused"
  );
  assert.equal(
    serverErrorKey(new Error("member not found")),
    "server_error_member_gone"
  );
  assert.equal(
    serverErrorKey(
      new Error(
        'duplicate key value violates unique constraint "categories_server_id_name_key"'
      )
    ),
    "category_error_taken"
  );
  assert.equal(serverErrorKey(new Error("boom")), null);
});

test("channel events skip DMs and thread replies", () => {
  const payload = {
    type: "INSERT",
    id: "m1",
    channel_id: "ch",
    created_at: "2026-12-24T10:00:00Z",
    thread_root_id: null,
  };
  assert.deepEqual(parseChannelEvent(payload), {
    id: "m1",
    channelId: "ch",
    createdAt: "2026-12-24T10:00:00Z",
    deleted: false,
  });
  assert.equal(
    parseChannelEvent({ ...payload, type: "DELETE" })?.deleted,
    true
  );
  const reply = { ...payload, thread_root_id: "r" };
  assert.equal(parseChannelEvent(reply), null);
  assert.equal(parseChannelEvent(reply, "r")?.id, "m1");
  assert.equal(parseChannelEvent(reply, "other"), null);
  assert.equal(parseChannelEvent(payload, "r"), null);
  assert.equal(parseChannelEvent(payload, "m1")?.id, "m1");
  assert.equal(
    parseChannelEvent({ ...payload, channel_id: null, dm_room_id: "d" }),
    null
  );
  assert.equal(parseChannelEvent(null), null);
});

const line = (id: string, minute: number, status?: "sending"): ChatLine => ({
  id,
  sender: "ana",
  mine: false,
  text: id,
  createdAt: `2026-12-24T10:0${minute}:00+00:00`,
  attachments: [],
  replyToId: null,
  edited: false,
  reactions: [],
  status,
});
const ids = (lines: ChatLine[]) => lines.map((l) => l.id);

test("a refresh drops what was deleted, and keeps what it could not know about", () => {
  const current = [
    line("older", 1),
    line("kept", 2),
    line("gone", 3),
    line("landed", 5),
    line("local-x", 6, "sending"),
  ];
  const known = new Map(
    current.filter((l) => l.id !== "landed").map((l) => [l.id, l])
  );
  const page = [line("kept", 2), line("new", 4)];

  // Full page: "older" is before it, so it stays.
  const full = refreshLines(current, page, {
    pageSize: 2,
    known,
    removed: new Set(),
  });
  assert.equal(full.gap, false);
  assert.deepEqual(ids(full.lines), [
    "older",
    "kept",
    "new",
    "landed",
    "local-x",
  ]);

  // The whole channel fits: "older" is gone too, and a removed message stays removed.
  assert.deepEqual(
    ids(
      refreshLines(current, page, {
        pageSize: 100,
        known,
        removed: new Set(["new"]),
      }).lines
    ),
    ["kept", "landed", "local-x"]
  );
});

test("a refresh keeps an edit made while it was loading", () => {
  const before = line("a", 1);
  const edited = { ...before, text: "new text", edited: true };
  const untouched = line("b", 2);
  const { lines } = refreshLines(
    [edited, untouched],
    [line("a", 1), { ...untouched, text: "changed by its sender" }],
    {
      pageSize: 100,
      known: new Map([
        ["a", before],
        ["b", untouched],
      ]),
      removed: new Set(),
    }
  );
  assert.deepEqual(
    lines.map((l) => l.text),
    ["new text", "changed by its sender"]
  );
});

test("a sent message replaces its local line", () => {
  const sent = toChannelLine(
    {
      id: "x",
      profile_id: "me",
      content: "hi",
      created_at: "2026-12-24T10:07:00+00:00",
      is_edited: null,
      is_spoiler: true,
      reply_to_message_id: null,
      expires_at: null,
    },
    "me"
  );
  assert.equal(sent.mine, true);
  assert.equal(sent.spoiler, true);
  const { lines } = refreshLines([line("local-x", 6, "sending")], [sent], {
    pageSize: 100,
    known: new Map(),
    removed: new Set(),
  });
  assert.deepEqual(ids(lines), ["x"]);
});

test("a private place lets in only the chosen roles and people", () => {
  const rows = accessRows(["role:r1", "member:p1"]);
  assert.equal(isPrivate(rows), true);
  assert.deepEqual(allowedKeys(rows), ["role:r1", "member:p1"]);
  assert.equal(isPrivate(accessRows([])), true);
  assert.equal(isPrivate([]), false);
  // Hidden from one role only: not private, and nobody is let in by name.
  const hidden = { ...rows[1], allow: 0, deny: 1 };
  assert.equal(isPrivate([hidden]), false);
  assert.deepEqual(allowedKeys([hidden]), []);
});

test("poll votes are counted per option and per person", () => {
  const poll = {
    question: "When?",
    options: ["Friday", "Saturday", "Sunday"],
    allow_multiple: true,
    poll_votes: [
      { profile_id: "me", option_index: 0 },
      { profile_id: "you", option_index: 0 },
      { profile_id: "you", option_index: 2 },
    ],
  };
  assert.deepEqual(tallyPoll(poll, "me"), {
    counts: [2, 0, 1],
    voters: 2,
    mine: [0],
  });
  assert.deepEqual(tallyPoll(withMyVotes(poll, "me", [1, 2]), "me"), {
    counts: [1, 1, 2],
    voters: 2,
    mine: [1, 2],
  });
  assert.equal(tallyPoll(withMyVotes(poll, "me", []), "me").voters, 1);
});

test("pressing a poll option picks it, and again takes it back", () => {
  assert.deepEqual(nextPollChoice([], 1, false), [1]);
  assert.deepEqual(nextPollChoice([0], 1, false), [1]);
  assert.deepEqual(nextPollChoice([0], 1, true), [0, 1]);
  assert.deepEqual(nextPollChoice([0, 1], 0, true), [1]);
  assert.deepEqual(nextPollChoice([1], 1, false), []);
  assert.deepEqual(cleanPollOptions([" a ", "", "b", "a"]), ["a", "b"]);
});

test("a poll sent twice is recognised by its question and options", () => {
  const poll = { question: "When?", options: ["Now", "Later"] };
  assert.equal(samePoll(poll, { ...poll, options: ["Now", "Later"] }), true);
  assert.equal(samePoll(poll, { ...poll, options: ["Now"] }), false);
  assert.equal(samePoll(poll, { ...poll, question: "Where?" }), false);
});

test("a deleted thread is told apart from other failures", () => {
  const refused = "thread root must be a top-level message in the same channel";
  assert.equal(isThreadGone(new Error(refused)), true);
  assert.equal(isThreadGone(new Error("Failed to fetch")), false);
  assert.equal(isThreadGone(null), false);
});

test("a channel file's path depends only on its message", () => {
  const path = (name: string) => channelFilePath("me", "ch", "m1", name);
  assert.equal(path("Cat.PNG"), "me/ch/m1.png");
  assert.equal(path("no extension"), "me/ch/m1.bin");
  assert.equal(path("a.b/../x"), "me/ch/m1.bin");
});
