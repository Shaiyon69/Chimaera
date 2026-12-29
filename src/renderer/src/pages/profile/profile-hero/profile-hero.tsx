import { useCallback, useContext, useMemo, useState } from "react";
import { userProfileContext } from "@renderer/context";
import { buildGameDetailsPath } from "@renderer/helpers";
import { useMobileLayout } from "@renderer/device";
import { Avatar, FullscreenMediaModal, Link } from "@renderer/components";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAppSelector, useDate, useFormat, useToast } from "@renderer/hooks";
import { CopyIcon, Gamepad2Icon, PencilIcon, SettingsIcon } from "lucide-react";
import { addSeconds } from "date-fns";

import { GameVisibilityBadge } from "@renderer/components/game-visibility-badge/game-visibility-badge";

import { EditProfileModal } from "../edit-profile-modal/edit-profile-modal";
import Skeleton from "react-loading-skeleton";
import { useBannerUpload } from "../use-banner-upload";
import { usePresence } from "@renderer/pages/friends/messapp/presence";
import {
  useAcceptedFriends,
  useMessappUserId,
} from "@renderer/pages/friends/messapp/use-messapp";
import type { GameShop } from "@types";
import "./profile-hero.scss";

export function ProfileHero() {
  const mobileLayout = useMobileLayout();
  const [showEditProfileModal, setShowEditProfileModal] = useState(false);
  const [showFullscreenAvatar, setShowFullscreenAvatar] = useState(false);

  const { isMe, userProfile, userStats, heroBackground, backgroundImage } =
    useContext(userProfileContext);
  const { showSuccessToast } = useToast();
  const { numberFormatter } = useFormat();

  const { gameRunning } = useAppSelector((state) => state.gameRunning);

  const friends = useAcceptedFriends(useMessappUserId());
  const friendId = !isMe && userProfile ? userProfile.id : null;
  const friendGame = usePresence(friendId ? [friendId] : [])(
    friendId ?? ""
  ).playing;

  const { t } = useTranslation("user_profile");
  const navigate = useNavigate();
  const { formatDistance } = useDate();

  const { replaceBanner, modals: bannerModals } = useBannerUpload();

  const handleAvatarClick = useCallback(() => {
    if (isMe) {
      setShowEditProfileModal(true);
    } else if (userProfile?.profileImageUrl) {
      setShowFullscreenAvatar(true);
    }
  }, [isMe, userProfile?.profileImageUrl]);

  const handleCopyFriendCode = useCallback(() => {
    if (!userProfile) return;
    void navigator.clipboard.writeText(userProfile.id);
    showSuccessToast(t("friend_code_copied"));
  }, [userProfile, showSuccessToast, t]);

  const stats: [string, string][] = userStats
    ? [
        [t("games"), numberFormatter.format(userStats.libraryCount)],
        [
          t("stat_played"),
          t("amount_hours_short", {
            amount: numberFormatter.format(
              Math.round(userStats.totalPlayTimeInSeconds.value / 3600)
            ),
          }),
        ],
        [
          t("stat_trophies"),
          numberFormatter.format(userStats.unlockedAchievementSum ?? 0),
        ],
        ...(isMe
          ? [
              [t("friends"), numberFormatter.format(friends.length)] as [
                string,
                string,
              ],
            ]
          : []),
      ]
    : [];

  const currentGame = useMemo(() => {
    if (isMe) {
      if (gameRunning)
        return {
          ...gameRunning,
          objectId: gameRunning.objectId,
          sessionDurationInSeconds: gameRunning.sessionDurationInMillis / 1000,
        };

      return null;
    }
    if (!friendGame) return null;

    return {
      title: friendGame.title,
      objectId: friendGame.objectId,
      shop: friendGame.shop as GameShop,
      sessionDurationInSeconds: friendGame.startedAt
        ? (Date.now() - friendGame.startedAt) / 1000
        : 0,
    };
  }, [isMe, friendGame, gameRunning]);

  return (
    <>
      <EditProfileModal
        visible={showEditProfileModal}
        onClose={() => setShowEditProfileModal(false)}
      />

      {isMe && bannerModals}

      <FullscreenMediaModal
        visible={showFullscreenAvatar}
        onClose={() => setShowFullscreenAvatar(false)}
        src={userProfile?.profileImageUrl}
        alt={userProfile?.displayName}
      />

      <section
        className="profile-hero__content-box"
        style={{ background: !backgroundImage ? heroBackground : undefined }}
      >
        {backgroundImage && (
          <img
            src={backgroundImage}
            alt=""
            className="profile-hero__background-image"
          />
        )}

        {isMe && (
          <button
            type="button"
            className="profile-hero__banner-button"
            onClick={replaceBanner}
            aria-label={t("change_banner")}
          />
        )}

        <div className="profile-hero__background-overlay">
          <div className="profile-hero__user-information">
            <button
              type="button"
              className="profile-hero__avatar-button"
              onClick={handleAvatarClick}
            >
              <Avatar
                size={mobileLayout ? 76 : 104}
                alt={userProfile?.displayName}
                src={userProfile?.profileImageUrl}
              />
            </button>

            <div className="profile-hero__information">
              {userProfile ? (
                <h2 className="profile-hero__display-name">
                  {userProfile.displayName}
                </h2>
              ) : (
                <h2 className="profile-hero__display-name">
                  <Skeleton width={150} />
                </h2>
              )}

              {userProfile?.bio && (
                <p className="profile-hero__bio">{userProfile.bio}</p>
              )}

              {currentGame && (
                <div className="profile-hero__chips">
                  <Link
                    className="profile-hero__playing"
                    to={buildGameDetailsPath({
                      ...currentGame,
                      objectId: currentGame.objectId,
                    })}
                    title={t("playing_for", {
                      amount: formatDistance(
                        addSeconds(
                          new Date(),
                          -currentGame.sessionDurationInSeconds
                        ),
                        new Date()
                      ),
                    })}
                  >
                    <Gamepad2Icon size={14} />
                    {t("playing", { game: currentGame.title })}
                  </Link>
                  <GameVisibilityBadge
                    isHiddenFromOthers={
                      "isHiddenFromOthers" in currentGame &&
                      currentGame.isHiddenFromOthers === true
                    }
                  />
                </div>
              )}
            </div>

            <div className="profile-hero__actions">
              {isMe && (
                <button
                  type="button"
                  className="profile-hero__edit"
                  onClick={() => setShowEditProfileModal(true)}
                >
                  <PencilIcon size={16} />
                  {t("edit_profile")}
                </button>
              )}
              {isMe && userProfile && (
                <button
                  type="button"
                  className="profile-hero__icon-button"
                  onClick={handleCopyFriendCode}
                  aria-label={t("copy_friend_code")}
                  title={t("copy_friend_code")}
                >
                  <CopyIcon size={18} />
                </button>
              )}
              {isMe && (
                <button
                  type="button"
                  className="profile-hero__icon-button profile-hero__settings"
                  onClick={() => navigate("/settings")}
                  aria-label={t("settings", { ns: "sidebar" })}
                  title={t("settings", { ns: "sidebar" })}
                >
                  <SettingsIcon size={18} />
                </button>
              )}
            </div>
          </div>

          {userStats && (
            <dl className="profile-hero__stats">
              {stats.map(([label, value]) => (
                <div key={label} className="profile-hero__stat">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>
    </>
  );
}
