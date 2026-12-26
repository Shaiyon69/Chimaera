import { userProfileContext } from "@renderer/context";
import {
  getProfileLibraryFilter,
  readStoredProfilePlatform,
  readStoredProfileSort,
  readStoredSouvenirSort,
} from "@renderer/helpers";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ProfileHero } from "../profile-hero/profile-hero";
import {
  useAppDispatch,
  useAppSelector,
  useUserDetails,
} from "@renderer/hooks";
import { setHeaderTitle } from "@renderer/features";
import { useTranslation } from "react-i18next";
import {
  findSouvenirByNotificationTarget,
  useSouvenirContentWarning,
} from "@shared";
import { LockedProfile } from "./locked-profile";
import { RecentGamesBox } from "./recent-games-box";
import { MostPlayedPanel } from "./user-stats-box";
import { ProfileFriendsCard, ProfileRecentlyPlayed } from "./profile-overview";
import { ProfileTabs, type ProfileTabType } from "./profile-tabs";
import { LibraryTab } from "./library-tab";
import { AchievementsTab } from "./achievements-tab";
import { SouvenirLightbox } from "./souvenir-lightbox";
import { useSouvenirActions } from "./use-souvenir-actions";
import type { ProfilePlatform } from "./library-tab";
import { AnimatePresence } from "framer-motion";
import { TelescopeIcon } from "@primer/octicons-react";
import { useSearchParams } from "react-router-dom";
import { ConfirmationModal } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import "./profile-content.scss";

type SortOption = "playtime" | "achievementCount" | "playedRecently";

// Stats now live in the achievements tab, so old `tab=stats` links land there.
const toProfileTab = (tab: string | null): ProfileTabType => {
  if (tab === "stats") return "achievements";
  return tab === "activity" || tab === "achievements" ? tab : "library";
};

export function ProfileContent() {
  const {
    userProfile,
    isMe,
    userStats,
    libraryGames,
    pinnedGames,
    getUserStats,
    getUserProfile,
    getUserLibraryGames,
    loadMoreLibraryGames,
    hasMoreLibraryGames,
    isLoadingLibraryGames,
    isAwaitingGames,
    souvenirs,
    hasMoreSouvenirs,
    isLoadingSouvenirs,
    loadMoreSouvenirs,
    updateSouvenir,
    removeSouvenir,
    loadedLibrarySortBy,
  } = useContext(userProfileContext);
  const { userDetails } = useUserDetails();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const requestedSouvenir = searchParams.get("souvenir");
  const attemptedDeepLinkPagesRef = useRef(new Set<string>());
  const disableNsfwAlert = useAppSelector(
    (state) => state.userPreferences.value?.disableNsfwAlert === true
  );
  const [sortBy, setSortBy] = useState<SortOption>(readStoredProfileSort);

  const prefetchedSortBy = useRef(readStoredProfileSort()).current;

  const handleSortChange = useCallback((nextSortBy: SortOption) => {
    setSortBy(nextSortBy);
    localStorage.setItem("profile-sort-by", nextSortBy);
  }, []);
  const [platform, setPlatform] = useState<ProfilePlatform>(
    readStoredProfilePlatform
  );

  const handlePlatformChange = useCallback((nextPlatform: ProfilePlatform) => {
    setPlatform(nextPlatform);
    localStorage.setItem("profile-platform", nextPlatform);
  }, []);
  const effectiveSortBy =
    !userProfile?.hasActiveSubscription && sortBy === "achievementCount"
      ? "playedRecently"
      : sortBy;

  const isCorrectingPrefetchedSort =
    Boolean(userProfile) &&
    sortBy === prefetchedSortBy &&
    effectiveSortBy !== prefetchedSortBy &&
    loadedLibrarySortBy !== effectiveSortBy;

  const libraryFilter = useMemo(
    () => getProfileLibraryFilter(platform),
    [platform]
  );

  const [activeTab, setActiveTab] = useState<ProfileTabType>(() =>
    toProfileTab(requestedTab)
  );

  const dispatch = useAppDispatch();

  const { t } = useTranslation("user_profile");
  const {
    likingKeys,
    visibilityKeys,
    deletingKeys,
    reportingKeys,
    reportedKeys,
    likeSouvenir,
    changeSouvenirVisibility,
    deleteSouvenir,
    reportSouvenir,
  } = useSouvenirActions({
    ownerUserId: userProfile?.id,
    canLike: Boolean(userDetails),
    canReport: Boolean(userDetails) && !isMe,
    updateSouvenir,
    removeSouvenir,
  });
  const {
    openSouvenirKey,
    openSouvenirIndex,
    openSouvenir: souvenir,
    pendingSouvenir,
    requestOpenSouvenir,
    confirmContentWarning,
    dismissContentWarning,
    closeSouvenir,
  } = useSouvenirContentWarning({
    souvenirs,
    disableNsfwAlert,
    ownerUserId: userProfile?.id,
  });

  const clearRequestedSouvenir = useCallback(() => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("souvenir");
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    attemptedDeepLinkPagesRef.current.clear();
  }, [requestedSouvenir, userProfile?.id]);

  useEffect(() => {
    if (!requestedSouvenir || !userProfile?.id) return;

    const normalizedTarget = requestedSouvenir.toLowerCase();
    const match = findSouvenirByNotificationTarget(
      souvenirs,
      requestedSouvenir
    );

    if (match) {
      requestOpenSouvenir(match);
      clearRequestedSouvenir();
      return;
    }

    if (isLoadingSouvenirs) return;
    const pageKey = `${normalizedTarget}:${souvenirs.length}`;
    if (hasMoreSouvenirs && !attemptedDeepLinkPagesRef.current.has(pageKey)) {
      attemptedDeepLinkPagesRef.current.add(pageKey);
      void loadMoreSouvenirs(readStoredSouvenirSort());
      return;
    }

    clearRequestedSouvenir();
  }, [
    clearRequestedSouvenir,
    hasMoreSouvenirs,
    isLoadingSouvenirs,
    loadMoreSouvenirs,
    requestOpenSouvenir,
    requestedSouvenir,
    souvenirs,
    userProfile?.id,
  ]);

  useEffect(() => {
    dispatch(setHeaderTitle(""));

    if (userProfile) {
      dispatch(setHeaderTitle(userProfile.displayName));
    }
  }, [userProfile, dispatch]);

  useEffect(() => {
    if (userProfile) {
      getUserLibraryGames(effectiveSortBy, true, libraryFilter);
    }
  }, [effectiveSortBy, libraryFilter, getUserLibraryGames, userProfile]);

  useEffect(() => {
    if (userProfile) {
      getUserStats(libraryFilter);
    }
  }, [libraryFilter, getUserStats, userProfile]);

  const handleLoadMore = useCallback(() => {
    if (
      (activeTab === "library" || activeTab === "achievements") &&
      hasMoreLibraryGames &&
      !isLoadingLibraryGames
    ) {
      loadMoreLibraryGames(effectiveSortBy, libraryFilter);
    }
  }, [
    activeTab,
    hasMoreLibraryGames,
    isLoadingLibraryGames,
    loadMoreLibraryGames,
    effectiveSortBy,
    libraryFilter,
  ]);

  useEffect(() => {
    const handlePinToggled = () => {
      if (userProfile) {
        getUserLibraryGames(effectiveSortBy, true, libraryFilter);
      }
    };

    window.addEventListener("hydra:game-pin-toggled", handlePinToggled);
    return () => {
      window.removeEventListener("hydra:game-pin-toggled", handlePinToggled);
    };
  }, [getUserLibraryGames, effectiveSortBy, libraryFilter, userProfile]);

  useEffect(() => {
    const refresh = () => {
      if (isMe) void getUserProfile();
    };
    window.addEventListener("hydra:game-visibility-updated", refresh);
    return () =>
      window.removeEventListener("hydra:game-visibility-updated", refresh);
  }, [getUserProfile, isMe]);

  // Reset tab when switching users
  useEffect(() => {
    setActiveTab(toProfileTab(requestedTab));
    setPlatform(readStoredProfilePlatform());
  }, [requestedTab, userProfile?.id]);

  const usersAreFriends = useMemo(() => {
    return userProfile?.relation?.status === "ACCEPTED";
  }, [userProfile]);

  const showOverview =
    Boolean(userProfile) &&
    (isMe ||
      !(
        userProfile?.profileVisibility === "PRIVATE" ||
        (userProfile?.profileVisibility === "FRIENDS" && !usersAreFriends)
      ));

  const content = (() => {
    if (!userProfile) return null;

    const shouldLockProfile =
      userProfile.profileVisibility === "PRIVATE" ||
      (userProfile.profileVisibility === "FRIENDS" && !usersAreFriends);

    if (!isMe && shouldLockProfile) {
      return <LockedProfile />;
    }

    return (
      <section className="profile-content__section">
        <div className="profile-content__main">
          <ProfileTabs activeTab={activeTab} onTabChange={setActiveTab} />

          <div className="profile-content__tab-panels">
            <AnimatePresence mode="wait">
              {activeTab === "library" && (
                <LibraryTab
                  sortBy={effectiveSortBy}
                  onSortChange={handleSortChange}
                  platform={platform}
                  onPlatformChange={handlePlatformChange}
                  pinnedGames={pinnedGames}
                  libraryGames={libraryGames}
                  hasMoreLibraryGames={hasMoreLibraryGames}
                  isAwaitingInitialLibrary={
                    isAwaitingGames || isCorrectingPrefetchedSort
                  }
                  userStats={userStats}
                  onLoadMore={handleLoadMore}
                  isMe={isMe}
                  hasActiveSubscription={Boolean(
                    userProfile.hasActiveSubscription
                  )}
                />
              )}

              {activeTab === "achievements" && (
                <AchievementsTab
                  platform={platform}
                  onPlatformChange={handlePlatformChange}
                  pinnedGames={pinnedGames}
                  libraryGames={libraryGames}
                  hasMoreLibraryGames={hasMoreLibraryGames}
                  isAwaitingInitialLibrary={
                    isAwaitingGames || isCorrectingPrefetchedSort
                  }
                  onLoadMore={handleLoadMore}
                />
              )}

              {activeTab === "activity" && (
                <div key="activity" className="profile-content__tab-panel">
                  {isAwaitingGames && <SkeletonRows count={4} />}
                  {!isAwaitingGames && userProfile.recentGames.length > 0 && (
                    <RecentGamesBox />
                  )}
                  {!isAwaitingGames && !userProfile.recentGames.length && (
                    <div className="profile-content__no-games">
                      <div className="profile-content__telescope-icon">
                        <TelescopeIcon size={24} />
                      </div>
                      <h2>{t("no_recent_activity_title")}</h2>
                      {isMe && <p>{t("no_recent_activity_description")}</p>}
                    </div>
                  )}
                  <div className="recent-games__most-played">
                    <MostPlayedPanel />
                  </div>
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </section>
    );
  })();

  return (
    <div>
      <div
        className={`profile-content__overview${isMe ? "" : " profile-content__overview--single"}`}
      >
        <div className="profile-content__overview-main">
          <ProfileHero />
          {showOverview && (
            <ProfileRecentlyPlayed onSeeAll={() => setActiveTab("activity")} />
          )}
        </div>
        {showOverview && isMe && <ProfileFriendsCard />}
      </div>

      {content}

      <SouvenirLightbox
        souvenir={souvenir}
        items={souvenirs}
        index={openSouvenirIndex}
        isOwner={isMe}
        canLike={Boolean(userDetails)}
        isLiking={Boolean(openSouvenirKey && likingKeys.has(openSouvenirKey))}
        isUpdatingVisibility={Boolean(
          openSouvenirKey && visibilityKeys.has(openSouvenirKey)
        )}
        isDeleting={Boolean(
          openSouvenirKey && deletingKeys.has(openSouvenirKey)
        )}
        isReporting={Boolean(
          openSouvenirKey && reportingKeys.has(openSouvenirKey)
        )}
        isReported={Boolean(
          openSouvenirKey && reportedKeys.has(openSouvenirKey)
        )}
        isContentWarningVisible={Boolean(pendingSouvenir)}
        onClose={closeSouvenir}
        onNavigate={(index) => {
          const nextSouvenir = souvenirs[index];
          return nextSouvenir ? requestOpenSouvenir(nextSouvenir) : false;
        }}
        onLike={(item) => void likeSouvenir(item)}
        onVisibilityChange={(item) => void changeSouvenirVisibility(item)}
        onDelete={deleteSouvenir}
        onReport={reportSouvenir}
      />

      <ConfirmationModal
        visible={Boolean(pendingSouvenir)}
        title={t("souvenir_content_warning_title")}
        descriptionText={t("souvenir_content_warning_description", {
          title: pendingSouvenir?.gameTitle ?? t("unknown_game"),
        })}
        confirmButtonLabel={t("allow_nsfw_content", {
          ns: "game_details",
        })}
        cancelButtonLabel={t("refuse_nsfw_content", {
          ns: "game_details",
        })}
        onConfirm={confirmContentWarning}
        onClose={dismissContentWarning}
        clickOutsideToClose={false}
      />
    </div>
  );
}
