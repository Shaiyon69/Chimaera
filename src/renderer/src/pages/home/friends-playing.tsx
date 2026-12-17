import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import { Avatar } from "@renderer/components";
import { buildGameDetailsPath } from "@renderer/helpers";
import { logger } from "@renderer/logger";
import type { GameShop } from "@types";
import { fetchFriends, type FriendRow } from "../friends/messapp/api";
import {
  readFriendsCache,
  useMessappUserId,
} from "../friends/messapp/use-messapp";
import { usePresence, useMinuteClock } from "../friends/messapp/presence";
import { playtimeLabel } from "../friends/messapp/presence-core";
import { shownName } from "../friends/messapp/profile-merge";

const MAX_ROWS = 4;

/** Accepted friends, cached first so the panel shows straight away. */
function useAcceptedFriends(userId: string | null) {
  const [friends, setFriends] = useState<FriendRow[]>([]);

  useEffect(() => {
    if (!userId) return setFriends([]);
    setFriends(readFriendsCache(userId));
    fetchFriends(userId)
      .then(setFriends)
      .catch((err) => logger.error("Failed to load friends for Home", err));
  }, [userId]);

  return friends.filter((f) => f.friendship.status === "accepted");
}

/** Online friends, players first. Renders nothing when no friend is online. */
export function FriendsPlaying() {
  const { t } = useTranslation(["home", "messapp"]);
  const navigate = useNavigate();
  const now = useMinuteClock();
  const friends = useAcceptedFriends(useMessappUserId());
  const presenceOf = usePresence(friends.map((f) => f.profile.id));

  const rows = friends
    .map((friend) => ({ friend, presence: presenceOf(friend.profile.id) }))
    .filter(({ presence }) => presence.online)
    .sort((a, b) => Number(!!b.presence.playing) - Number(!!a.presence.playing))
    .slice(0, MAX_ROWS);

  if (!rows.length) return null;

  return (
    <section className="home__friends" aria-label={t("friends_playing")}>
      <h2 className="home__friends-title">{t("friends_playing")}</h2>
      {rows.map(({ friend, presence }) => {
        const { profile } = friend;
        const playing = presence.playing;
        const time = playtimeLabel(playing?.startedAt, now);

        // A friend in a game opens that game's page; otherwise their chat.
        const open = () =>
          navigate(
            playing
              ? buildGameDetailsPath({
                  shop: playing.shop as GameShop,
                  objectId: playing.objectId,
                  title: playing.title,
                })
              : "/friends"
          );

        return (
          <button
            type="button"
            key={profile.id}
            className="home__friend"
            onClick={open}
          >
            <span
              className={
                playing
                  ? "home__friend-avatar home__friend-avatar--playing"
                  : "home__friend-avatar"
              }
            >
              <Avatar size={40} src={profile.avatar_url} alt="" />
            </span>
            <span className="home__friend-text">
              <span className="home__friend-name">{shownName(profile)}</span>
              {playing ? (
                <span className="home__friend-game">
                  {time ? `${playing.title}, ${time}` : playing.title}
                </span>
              ) : (
                <span className="home__friend-online">
                  <span className="home__friend-dot" aria-hidden="true" />
                  {t("messapp:online")}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </section>
  );
}
