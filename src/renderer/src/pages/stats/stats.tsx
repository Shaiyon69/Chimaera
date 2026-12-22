import { useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "@primer/octicons-react";
import { Tooltip } from "react-tooltip";
import cn from "classnames";
import type { GameShop, PlaySession } from "@types";
import { getPlayTimeHoursAndMinutes } from "@shared";
import { useDate } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { logger } from "@renderer/logger";
import {
  currentStreak,
  periodOf,
  statsFor,
  type GamePlay,
  type StatsRange,
} from "./stats-core";
import { StatsSkeleton } from "./stats-skeleton";
import "./stats.scss";

const RANGES: StatsRange[] = ["week", "month", "year"];
const TOP_GAMES = 8;

export default function Stats() {
  const { t, i18n } = useTranslation("stats");
  const { formatDate } = useDate();
  const navigate = useNavigate();
  const tooltipId = useId();
  const [sessions, setSessions] = useState<PlaySession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [range, setRange] = useState<StatsRange>("week");
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    window.electron
      .getAllPlaySessions()
      .then(setSessions)
      .catch((error) => {
        logger.error("Failed to load play sessions", error);
        setFailed(true);
      });
  }, []);

  const period = useMemo(
    () => periodOf(range, offset, new Date()),
    [range, offset]
  );
  const stats = useMemo(
    () => (sessions ? statsFor(sessions, range, period) : null),
    [sessions, range, period]
  );
  const streak = useMemo(
    () => (sessions ? currentStreak(sessions, new Date()) : 0),
    [sessions]
  );

  const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(i18n.language, options).format(date);
  const duration = (ms: number) => {
    const { hours, minutes } = getPlayTimeHoursAndMinutes(ms);
    if (hours === 0) return t("minutes", { minutes });
    return minutes === 0
      ? t("hours", { hours })
      : t("hours_minutes", { hours, minutes });
  };

  const bucketName = (date: Date) =>
    range === "year"
      ? format(date, { month: "long" })
      : format(date, { weekday: "long", month: "long", day: "numeric" });
  const bucketLabel = (date: Date) => {
    if (range === "year") return format(date, { month: "short" });
    if (range === "week") return format(date, { weekday: "short" });
    // Every day of a month does not fit, so label each fifth one.
    return date.getDate() === 1 || date.getDate() % 5 === 0
      ? String(date.getDate())
      : "";
  };

  const lastDay = new Date(period.end.getTime() - 1);
  const periodLabel = {
    week: `${format(period.start, { month: "short", day: "numeric" })} – ${format(lastDay, { month: "short", day: "numeric", year: "numeric" })}`,
    month: format(period.start, { month: "long", year: "numeric" }),
    year: format(period.start, { year: "numeric" }),
  }[range];

  const openGame = (game: GamePlay) => {
    const split = game.gameKey.indexOf(":");
    navigate(
      buildGameDetailsPath({
        shop: game.gameKey.slice(0, split) as GameShop,
        objectId: game.gameKey.slice(split + 1),
        title: game.title ?? "",
      })
    );
  };

  if (failed) {
    return (
      <section className="stats">
        <p className="stats__empty" role="alert">
          {t("load_failed")}
        </p>
      </section>
    );
  }
  if (!stats || !sessions) return <StatsSkeleton />;

  const peak = Math.max(...stats.buckets.map((bucket) => bucket.ms));
  const facts = [
    [t("total"), duration(stats.totalMs)],
    [t("games_played"), String(stats.games.length)],
    stats.busiest && [
      t(range === "year" ? "busiest_month" : "busiest_day"),
      bucketName(stats.busiest.start),
      duration(stats.busiest.ms),
    ],
    stats.longestSession && [
      t("longest_session"),
      duration(stats.longestSession.durationMs),
      stats.longestSession.title ?? t("removed_game"),
    ],
    [t("longest_streak"), t("days", { count: stats.longestStreak })],
    offset === 0 && [t("current_streak"), t("days", { count: streak })],
  ].filter((fact) => !!fact);

  return (
    <section className="stats">
      <div className="stats__toolbar">
        <div className="stats__ranges" role="group" aria-label={t("range")}>
          {RANGES.map((value) => (
            <button
              key={value}
              type="button"
              className={cn("stats__range", {
                "stats__range--active": range === value,
              })}
              aria-pressed={range === value}
              onClick={() => {
                setRange(value);
                setOffset(0);
              }}
            >
              {t(value)}
            </button>
          ))}
        </div>
        <div className="stats__period">
          <button
            type="button"
            className="stats__step"
            aria-label={t("previous")}
            disabled={
              sessions.length === 0 ||
              sessions[0].startedAt >= period.start.getTime()
            }
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeftIcon size={16} />
          </button>
          <h2 aria-live="polite">{periodLabel}</h2>
          <button
            type="button"
            className="stats__step"
            aria-label={t("next")}
            disabled={offset === 0}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRightIcon size={16} />
          </button>
        </div>
      </div>

      {stats.totalMs === 0 ? (
        <p className="stats__empty">
          {t(sessions.length === 0 ? "no_sessions" : "nothing_played")}
        </p>
      ) : (
        <>
          <div className="stats__panel">
            <div className="stats__chart-head">
              <h3>{t(range === "year" ? "by_month" : "by_day")}</h3>
              <span>{t("peak", { duration: duration(peak) })}</span>
            </div>
            <ol className="stats__chart">
              {stats.buckets.map((bucket) => {
                const value = `${bucketName(bucket.start)}: ${duration(bucket.ms)}`;
                return (
                  <li
                    key={bucket.start.getTime()}
                    className="stats__column"
                    data-tooltip-id={tooltipId}
                    data-tooltip-content={value}
                  >
                    <span className="stats__column-value">{value}</span>
                    <span className="stats__plot" aria-hidden="true">
                      {bucket.ms > 0 && (
                        <span
                          className="stats__bar"
                          style={{ height: `${(bucket.ms / peak) * 100}%` }}
                        />
                      )}
                    </span>
                    <span className="stats__column-label" aria-hidden="true">
                      {bucketLabel(bucket.start)}
                    </span>
                  </li>
                );
              })}
            </ol>
            <Tooltip id={tooltipId} place="top" />
          </div>

          <div className="stats__columns">
            <div className="stats__panel">
              <h3>{t("top_games")}</h3>
              <ol className="stats__games">
                {stats.games.slice(0, TOP_GAMES).map((game) => (
                  <li key={game.gameKey}>
                    <button
                      type="button"
                      className="stats__game"
                      disabled={!game.title}
                      onClick={() => openGame(game)}
                    >
                      <span className="stats__game-title">
                        {game.title ?? t("removed_game")}
                      </span>
                      <span className="stats__game-time">
                        {duration(game.ms)}
                      </span>
                      <span className="stats__game-track" aria-hidden="true">
                        <span
                          style={{
                            width: `${(game.ms / stats.games[0].ms) * 100}%`,
                          }}
                        />
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>

            <div className="stats__panel">
              <h3>
                {range === "year"
                  ? t("recap", { year: periodLabel })
                  : t("summary")}
              </h3>
              <dl className="stats__facts">
                {facts.map(([label, value, detail]) => (
                  <div key={label} className="stats__fact">
                    <dt>{label}</dt>
                    <dd>
                      {value}
                      {detail && <small>{detail}</small>}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </>
      )}

      {sessions.length > 0 && (
        <p className="stats__note">
          {t("recorded_since", { date: formatDate(sessions[0].startedAt) })}
        </p>
      )}
    </section>
  );
}
