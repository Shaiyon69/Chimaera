import { useContext, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRightIcon, ClockIcon, TrophyIcon } from "lucide-react";
import { userProfileContext } from "@renderer/context";
import { buildGameDetailsPath } from "@renderer/helpers";
import { useMobileLayout } from "@renderer/device";
import { useFormat } from "@renderer/hooks";
import { ArtFallback } from "@renderer/components/art-fallback/art-fallback";
import { tintFromArt } from "@renderer/components/game-art/art-accent";
import { GameArt } from "@renderer/components/game-art/game-art";
import {
  useAcceptedFriends,
  useMessappUserId,
} from "@renderer/pages/friends/messapp/use-messapp";
import { usePresence } from "@renderer/pages/friends/messapp/presence";
import { shownName } from "@renderer/pages/friends/messapp/profile-merge";
import { PersonAvatar } from "@renderer/pages/friends/person-avatar";
import type { UserGame } from "@types";
import "./profile-overview.scss";

/** Matches the row min height and gap in profile-overview.scss. */
const FRIEND_ROW_HEIGHT = 56;
const FRIEND_ROW_GAP = 2;

const playedAt = (game: UserGame) =>
  game.lastTimePlayed ? new Date(game.lastTimePlayed).getTime() : 0;

export function ProfileRecentlyPlayed({
  onSeeAll,
}: Readonly<{ onSeeAll: () => void }>) {
  const mobileLayout = useMobileLayout();
  const { userProfile } = useContext(userProfileContext);
  const { t } = useTranslation("user_profile");
  const { numberFormatter } = useFormat();
  const navigate = useNavigate();

  const games = useMemo(
    () =>
      [...(userProfile?.recentGames ?? [])]
        .sort((a, b) => playedAt(b) - playedAt(a))
        // A phone scrolls the row sideways, so it has room for more.
        .slice(0, mobileLayout ? 8 : 4),
    [userProfile?.recentGames, mobileLayout]
  );

  if (!games.length) return null;

  return (
    <section className="profile-recent">
      <header className="profile-overview__head">
        <h2 className="profile-overview__title">{t("recently_played")}</h2>
        <button
          type="button"
          className="profile-overview__arrow"
          onClick={onSeeAll}
          aria-label={t("view_all")}
          title={t("view_all")}
        >
          <ArrowRightIcon size={18} />
        </button>
      </header>

      <div className="profile-recent__grid">
        {games.map((game) => {
          const playTime =
            game.playTimeInSeconds < 3600
              ? t("amount_minutes_short", {
                  amount: Math.round(game.playTimeInSeconds / 60),
                })
              : t("amount_hours_short", {
                  amount: numberFormatter.format(
                    Math.round(game.playTimeInSeconds / 3600)
                  ),
                });
          const progress = game.achievementCount
            ? game.unlockedAchievementCount / game.achievementCount
            : 0;

          return (
            <button
              key={`${game.shop}:${game.objectId}`}
              type="button"
              className="profile-recent__card"
              data-art-tint
              onClick={() => navigate(buildGameDetailsPath(game))}
            >
              <span className="profile-recent__art">
                <GameArt
                  sources={[
                    game.customLibraryHeroImageUrl,
                    game.libraryHeroImageUrl,
                    game.customLibraryImageUrl,
                    game.libraryImageUrl,
                    game.coverImageUrl,
                    game.iconUrl,
                  ]}
                  size={200}
                  onLoad={tintFromArt}
                  fallback={<ArtFallback title={game.title} variant="banner" />}
                />
              </span>
              <span className="profile-recent__name">{game.title}</span>
              <span className="profile-recent__meta">
                <span className="profile-recent__stat">
                  <ClockIcon size={14} aria-label={t("stat_played")} />
                  {playTime}
                </span>
                {game.achievementCount > 0 && (
                  <span className="profile-recent__stat">
                    <TrophyIcon size={14} aria-label={t("stat_trophies")} />
                    {game.unlockedAchievementCount} / {game.achievementCount}
                  </span>
                )}
              </span>
              {game.achievementCount > 0 && (
                <span className="profile-recent__track" aria-hidden="true">
                  <span style={{ width: `${progress * 100}%` }} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function ProfileFriendsCard() {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation(["user_profile", "messapp"]);
  const navigate = useNavigate();
  const accepted = useAcceptedFriends(useMessappUserId());
  const presenceOf = usePresence(accepted.map((f) => f.profile.id));

  // The card is as tall as the column beside it, so show the rows that fit.
  const [list, setList] = useState<HTMLUListElement | null>(null);
  const [shownCount, setShownCount] = useState(0);
  useEffect(() => {
    if (!list) return;
    const observer = new ResizeObserver(() =>
      setShownCount(
        Math.floor(
          (list.clientHeight + FRIEND_ROW_GAP) /
            (FRIEND_ROW_HEIGHT + FRIEND_ROW_GAP)
        )
      )
    );
    observer.observe(list);
    return () => observer.disconnect();
  }, [list]);

  const rank = ({ online, playing }: ReturnType<typeof presenceOf>) =>
    Number(online) + Number(Boolean(playing));
  const friends = accepted
    .map(({ profile }) => ({
      profile,
      name: shownName(profile),
      presence: presenceOf(profile.id),
    }))
    .sort((a, b) => rank(b.presence) - rank(a.presence))
    // A phone stacks the card under the rest, so no column height to fill.
    .slice(0, mobileLayout ? 5 : shownCount);

  return (
    <aside className="profile-friends">
      <header className="profile-overview__head">
        <h2 className="profile-overview__title">
          {t("friends")}
          {accepted.length > 0 && (
            <span className="profile-overview__count">{accepted.length}</span>
          )}
        </h2>
        <button
          type="button"
          className="profile-overview__arrow"
          onClick={() => navigate("/friends")}
          aria-label={t("view_all")}
          title={t("view_all")}
        >
          <ArrowRightIcon size={18} />
        </button>
      </header>

      {accepted.length === 0 ? (
        <p className="profile-friends__empty">{t("no_friends_yet")}</p>
      ) : (
        <ul ref={setList} className="profile-friends__list">
          {friends.map(({ profile, name, presence }) => (
            <li key={profile.id}>
              <button
                type="button"
                className="profile-friends__row"
                onClick={() => navigate(`/profile/${profile.id}`)}
              >
                <span
                  className={`profile-friends__avatar${presence.online || presence.playing ? " profile-friends__avatar--online" : ""}`}
                >
                  <PersonAvatar profile={profile} />
                </span>
                <span className="profile-friends__text">
                  <span className="profile-friends__name">{name}</span>
                  <span
                    className={
                      presence.playing
                        ? "profile-friends__status profile-friends__status--playing"
                        : "profile-friends__status"
                    }
                  >
                    {presence.playing
                      ? t("playing", { game: presence.playing.title })
                      : t(`messapp:${presence.status}`)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
