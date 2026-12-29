import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import cn from "classnames";

import { GameArt } from "@renderer/components/game-art/game-art";
import { useMobileLayout } from "@renderer/device";
import { isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";
import type { MessappProfile } from "./messapp/api";
import { steamArt } from "./messapp/friend-profile-core";
import { fetchLastPlayed } from "./messapp/library-sync";
import { useMinuteClock } from "./messapp/presence";
import {
  playtimeLabel,
  type FriendPresence,
  type PlayingNow,
} from "./messapp/presence-core";
import { firstName, shownName } from "./messapp/profile-merge";
import { PersonAvatar } from "./person-avatar";
import { PresenceDot } from "./presence-dot";
import "./active-friends.scss";

interface ActiveFriendsProps<T> {
  /** In the order to show them. */
  friends: T[];
  presenceOf: (id: string) => FriendPresence;
  /** For a narrow place: a phone, or the chat list. */
  isCompact?: boolean;
  onSelect: (friend: T) => void;
}

/** Up to this many share the row as cards; more are bubbles. */
const MAX_CARDS = 5;
const MAX_COMPACT_CARDS = 2;

/** A plain mouse wheel moves the row, and the page again once the row is at its end. */
const onWheel = (event: WheelEvent) => {
  const row = event.currentTarget as HTMLElement;
  if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
  const before = row.scrollLeft;
  // Some mice count in lines, not pixels.
  row.scrollLeft += event.deltaY * (event.deltaMode ? 30 : 1);
  if (row.scrollLeft !== before) event.preventDefault();
};

// React listens to the wheel passively, which cannot hold the page still.
const listenToWheel = (row: HTMLUListElement | null) => {
  row?.addEventListener("wheel", onWheel, { passive: false });
};

/** The game a friend played last; asked for only while they play nothing. */
const useLastPlayed = (profileId: string, playing: PlayingNow | null) => {
  const [game, setGame] =
    useState<Awaited<ReturnType<typeof fetchLastPlayed>>>(null);

  // The game seen here is newer than the saved one, which their PC sends a moment after it ends.
  const seen = useRef(false);
  if (playing) seen.current = true;
  useEffect(() => {
    if (!playing) return;
    setGame({
      shop: playing.shop,
      object_id: playing.objectId,
      title: playing.title,
      icon_url: playing.iconUrl,
    });
    // Presence is a new object at every sync; only another game matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing?.shop, playing?.objectId]);

  const wanted = !playing;
  useEffect(() => {
    if (!wanted || seen.current) return;
    let gone = false;
    fetchLastPlayed(profileId)
      .then((found) => {
        if (!gone) setGame(found);
      })
      .catch((err) => logger.warn("Failed to read a last played game", err));
    return () => {
      gone = true;
    };
  }, [profileId, wanted]);
  return wanted ? game : null;
};

/** What a card has room for: the picture, what they do, and the game's art behind it. */
function CardBody({
  profile,
  presence: { playing, status },
  children,
}: Readonly<{
  profile: MessappProfile;
  presence: FriendPresence;
  children: ReactNode;
}>) {
  const { t } = useTranslation("messapp");
  const time = playtimeLabel(playing?.startedAt, useMinuteClock());
  const last = useLastPlayed(profile.id, playing);
  const art = playing
    ? steamArt(playing.shop, playing.objectId)
    : last && steamArt(last.shop, last.object_id);
  const lines = playing
    ? [playing.state, time]
    : [profile.status_text, last && t("last_played", { game: last.title })];

  return (
    <>
      {/* The website's security policy refuses pictures from the game stores. */}
      {!isWebsite && (
        <GameArt
          className={cn("active-friends__art", {
            "active-friends__art--past": !playing,
          })}
          sources={[
            art && `${art}/library_hero.jpg`,
            playing?.iconUrl ?? last?.icon_url,
          ]}
        />
      )}
      {children}
      <span className="active-friends__text">
        <span className="active-friends__name">{firstName(profile)}</span>
        <span className="active-friends__doing">
          {playing ? t("playing", { game: playing.title }) : t(status)}
        </span>
        {lines.map(
          (line) =>
            line && (
              <span key={line} className="active-friends__more">
                {line}
              </span>
            )
        )}
      </span>
    </>
  );
}

/** Friends online now, in one row: a few fill it, many scroll sideways. */
export function ActiveFriends<T extends { profile: MessappProfile }>({
  friends,
  presenceOf,
  isCompact: compactAnyway,
  onSelect,
}: Readonly<ActiveFriendsProps<T>>) {
  const mobileLayout = useMobileLayout();
  const isCompact = compactAnyway ?? mobileLayout;
  const { t } = useTranslation("messapp");
  if (!friends.length) return null;

  const cards = friends.length <= (isCompact ? MAX_COMPACT_CARDS : MAX_CARDS);

  return (
    <ul
      ref={listenToWheel}
      className={cn("active-friends", {
        "active-friends--compact": isCompact,
        "active-friends--cards": cards,
      })}
      aria-label={t("active_now")}
    >
      {friends.map((friend) => {
        const { profile } = friend;
        const presence = presenceOf(profile.id);
        const { playing, status } = presence;
        const doing = playing
          ? t("playing", { game: playing.title })
          : t(status);
        const label = `${shownName(profile)}, ${doing}`;
        const avatar = (
          <span
            className={cn("active-friends__avatar", {
              "active-friends__avatar--playing": playing,
            })}
          >
            <PersonAvatar profile={profile} large />
            {/* The ring already says "playing"; only Do Not Disturb adds to it. */}
            {(!playing || status === "dnd") && <PresenceDot status={status} />}
          </span>
        );
        return (
          <li key={profile.id}>
            <button
              type="button"
              className="active-friends__person"
              title={label}
              aria-label={label}
              onClick={() => onSelect(friend)}
            >
              {!cards && playing && (
                <span className="active-friends__game">
                  <span>{playing.title}</span>
                </span>
              )}
              {cards ? (
                <CardBody profile={profile} presence={presence}>
                  {avatar}
                </CardBody>
              ) : (
                <>
                  {avatar}
                  <span className="active-friends__name">
                    {firstName(profile)}
                  </span>
                </>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
