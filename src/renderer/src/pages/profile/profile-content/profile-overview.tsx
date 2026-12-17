import { useContext, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRightIcon } from "lucide-react";
import { userProfileContext } from "@renderer/context";
import { buildGameDetailsPath } from "@renderer/helpers";
import { useFormat } from "@renderer/hooks";
import { Avatar } from "@renderer/components";
import { tintFor } from "@renderer/pages/library/library-game-row";
import type { UserGame } from "@types";
import "./profile-overview.scss";

const playedAt = (game: UserGame) =>
  game.lastTimePlayed ? new Date(game.lastTimePlayed).getTime() : 0;

export function ProfileRecentlyPlayed({
  onSeeAll,
}: Readonly<{ onSeeAll: () => void }>) {
  const { userProfile } = useContext(userProfileContext);
  const { t } = useTranslation("user_profile");
  const { numberFormatter } = useFormat();
  const navigate = useNavigate();

  const games = useMemo(
    () =>
      [...(userProfile?.recentGames ?? [])]
        .sort((a, b) => playedAt(b) - playedAt(a))
        .slice(0, 4),
    [userProfile?.recentGames]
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
          const [bg, fg] = tintFor(game.title);
          const hours = numberFormatter.format(
            Math.round(game.playTimeInSeconds / 3600)
          );
          const progress = game.achievementCount
            ? game.unlockedAchievementCount / game.achievementCount
            : 0;

          return (
            <button
              key={`${game.shop}:${game.objectId}`}
              type="button"
              className="profile-recent__card"
              style={{ "--tint": bg } as React.CSSProperties}
              onClick={() => navigate(buildGameDetailsPath(game))}
            >
              <span
                className="profile-recent__badge"
                style={{ background: bg, color: fg }}
                aria-hidden="true"
              >
                {game.title.charAt(0).toUpperCase()}
              </span>
              <span className="profile-recent__name">{game.title}</span>
              <span className="profile-recent__meta">
                {game.achievementCount
                  ? t("recent_game_progress", {
                      hours,
                      unlocked: game.unlockedAchievementCount,
                      total: game.achievementCount,
                    })
                  : t("amount_hours_short", { amount: hours })}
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
  const { userProfile } = useContext(userProfileContext);
  const { t } = useTranslation("user_profile");
  const navigate = useNavigate();

  const friends = userProfile?.friends ?? [];

  return (
    <aside className="profile-friends">
      <header className="profile-overview__head">
        <h2 className="profile-overview__title">{t("friends")}</h2>
      </header>

      {friends.length === 0 ? (
        <p className="profile-friends__empty">{t("no_friends_yet")}</p>
      ) : (
        <ul className="profile-friends__list">
          {friends.map((friend) => (
            <li key={friend.id}>
              <button
                type="button"
                className="profile-friends__row"
                onClick={() => navigate(`/profile/${friend.id}`)}
              >
                <Avatar
                  size={44}
                  src={friend.profileImageUrl}
                  alt={friend.displayName}
                />
                <span className="profile-friends__text">
                  <span className="profile-friends__name">
                    {friend.displayName}
                  </span>
                  <span
                    className={
                      friend.currentGame
                        ? "profile-friends__status profile-friends__status--playing"
                        : "profile-friends__status"
                    }
                  >
                    {friend.currentGame
                      ? t("playing", { game: friend.currentGame.title })
                      : friend.isOnline
                        ? t("friend_online")
                        : t("friend_offline")}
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
