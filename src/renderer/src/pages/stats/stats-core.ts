import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "date-fns";
import type { PlaySession } from "@types";

export type StatsRange = "week" | "month" | "year";

export interface PlayBucket {
  start: Date;
  ms: number;
}

export interface GamePlay {
  gameKey: string;
  title: string | null;
  ms: number;
}

export interface PlayStats {
  totalMs: number;
  buckets: PlayBucket[];
  games: GamePlay[];
  longestSession: PlaySession | null;
  longestStreak: number;
  busiest: PlayBucket | null;
}

/** The week, month or year `offset` periods away from the one holding `now`. */
export const periodOf = (range: StatsRange, offset: number, now: Date) => {
  if (range === "week") {
    const start = addWeeks(startOfWeek(now, { weekStartsOn: 1 }), offset);
    return { start, end: addWeeks(start, 1) };
  }
  if (range === "month") {
    const start = addMonths(startOfMonth(now), offset);
    return { start, end: addMonths(start, 1) };
  }
  const start = addYears(startOfYear(now), offset);
  return { start, end: addYears(start, 1) };
};

// The part of a session inside a span, so play past midnight counts on both days.
const overlapMs = (session: PlaySession, start: Date, end: Date) =>
  Math.max(
    0,
    Math.min(session.startedAt + session.durationMs, end.getTime()) -
      Math.max(session.startedAt, start.getTime())
  );

/** Every day with play in it, as local midnights in order. */
const playedDays = (sessions: PlaySession[]) => {
  const days = new Set<number>();
  for (const session of sessions) {
    const end = session.startedAt + session.durationMs;
    for (
      let day = startOfDay(session.startedAt);
      day.getTime() < end;
      day = addDays(day, 1)
    ) {
      days.add(day.getTime());
    }
  }
  return [...days].sort((a, b) => a - b);
};

const runsOf = (days: number[]) => {
  const runs: { last: number; length: number }[] = [];
  for (const day of days) {
    const run = runs.at(-1);
    if (run && addDays(run.last, 1).getTime() === day) {
      run.last = day;
      run.length += 1;
    } else {
      runs.push({ last: day, length: 1 });
    }
  }
  return runs;
};

/** Days played in a row up to today; a day not played yet does not break the run. */
export const currentStreak = (sessions: PlaySession[], now: Date) => {
  const run = runsOf(playedDays(sessions)).at(-1);
  const yesterday = addDays(startOfDay(now), -1).getTime();
  return run && run.last >= yesterday ? run.length : 0;
};

export const statsFor = (
  sessions: PlaySession[],
  range: StatsRange,
  { start, end }: { start: Date; end: Date }
): PlayStats => {
  const inside = sessions.filter((s) => overlapMs(s, start, end) > 0);

  const buckets: PlayBucket[] = [];
  const next = range === "year" ? addMonths : addDays;
  for (let at = start; at < end; at = next(at, 1)) {
    const until = next(at, 1);
    buckets.push({
      start: at,
      ms: inside.reduce((sum, s) => sum + overlapMs(s, at, until), 0),
    });
  }

  const games = new Map<string, GamePlay>();
  let longestSession: PlaySession | null = null;
  for (const session of inside) {
    const game = games.get(session.gameKey) ?? {
      gameKey: session.gameKey,
      title: session.title,
      ms: 0,
    };
    game.ms += overlapMs(session, start, end);
    games.set(session.gameKey, game);
    if (!longestSession || session.durationMs > longestSession.durationMs) {
      longestSession = session;
    }
  }

  const days = playedDays(inside).filter(
    (day) => day >= start.getTime() && day < end.getTime()
  );
  const busiest = buckets.reduce<PlayBucket | null>(
    (best, bucket) => (bucket.ms > (best?.ms ?? 0) ? bucket : best),
    null
  );

  return {
    totalMs: buckets.reduce((sum, bucket) => sum + bucket.ms, 0),
    buckets,
    games: [...games.values()].sort((a, b) => b.ms - a.ms),
    longestSession,
    longestStreak: Math.max(0, ...runsOf(days).map((run) => run.length)),
    busiest,
  };
};
