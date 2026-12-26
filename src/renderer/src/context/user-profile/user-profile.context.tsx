import {
  appendProfileLibraryFilterParams,
  darkenColor,
  ensureArray,
  getProfileLibraryFilter,
  readStoredProfilePlatform,
  readStoredProfileSort,
  readStoredSouvenirSort,
  type ProfileLibraryFilter,
} from "@renderer/helpers";
import { useAppSelector, useToast } from "@renderer/hooks";
import {
  fetchFriends,
  type FriendRow,
} from "@renderer/pages/friends/messapp/api";
import {
  friendLibraryPage,
  friendStats,
  toFriendProfile,
} from "@renderer/pages/friends/messapp/friend-profile-core";
import {
  fetchFriendRows,
  knownFriendRows,
} from "@renderer/pages/friends/messapp/library-sync";
import type { LibraryRow } from "@renderer/pages/friends/messapp/library-sync-core";
import {
  currentUserId,
  readFriendsCache,
} from "@renderer/pages/friends/messapp/use-messapp";
import type {
  Badge,
  ProfileSouvenir,
  SouvenirsHiddenReason,
  SouvenirsResponse,
  SouvenirSort,
  UserProfile,
  UserStats,
  UserGame,
} from "@types";
import {
  buildUserSouvenirsPath,
  getSouvenirKey,
  normalizeProfileSouvenir,
} from "@shared";
import { logger } from "@renderer/logger";
import { average } from "color.js";

import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export interface UserProfileContext {
  userProfile: UserProfile | null;
  heroBackground: string;
  /* Indicates if the current user is viewing their own profile */
  isMe: boolean;
  userStats: UserStats | null;
  getUserProfile: () => Promise<void>;
  getUserStats: (filter?: ProfileLibraryFilter) => Promise<void>;
  getUserLibraryGames: (
    sortBy?: string,
    reset?: boolean,
    filter?: ProfileLibraryFilter
  ) => Promise<void>;
  loadMoreLibraryGames: (
    sortBy?: string,
    filter?: ProfileLibraryFilter
  ) => Promise<boolean>;
  setSelectedBackgroundImage: React.Dispatch<React.SetStateAction<string>>;
  backgroundImage: string;
  badges: Badge[];
  libraryGames: UserGame[];
  pinnedGames: UserGame[];
  hasMoreLibraryGames: boolean;
  isLoadingLibraryGames: boolean;
  /** The profile is on screen, but its games are still on the way. */
  isAwaitingGames: boolean;
  souvenirs: ProfileSouvenir[];
  souvenirsTotal: number;
  hasReachedSouvenirLimit: boolean;
  souvenirsHiddenReason: SouvenirsHiddenReason;
  hasMoreSouvenirs: boolean;
  isLoadingSouvenirs: boolean;
  getUserSouvenirs: (sortBy?: SouvenirSort) => Promise<boolean>;
  loadMoreSouvenirs: (sortBy?: SouvenirSort) => Promise<boolean>;
  updateSouvenir: (
    souvenirId: string,
    update: Partial<ProfileSouvenir>
  ) => void;
  removeSouvenir: (souvenirId: string) => Promise<void>;
  loadedLibrarySortBy: string | null;
}

export const DEFAULT_USER_PROFILE_BACKGROUND = "#151515B3";

export const userProfileContext = createContext<UserProfileContext>({
  userProfile: null,
  heroBackground: DEFAULT_USER_PROFILE_BACKGROUND,
  isMe: false,
  userStats: null,
  getUserProfile: async () => {},
  getUserStats: async (_filter?: ProfileLibraryFilter) => {},
  getUserLibraryGames: async (
    _sortBy?: string,
    _reset?: boolean,
    _filter?: ProfileLibraryFilter
  ) => {},
  loadMoreLibraryGames: async (
    _sortBy?: string,
    _filter?: ProfileLibraryFilter
  ) => false,
  setSelectedBackgroundImage: () => {},
  backgroundImage: "",
  badges: [],
  libraryGames: [],
  pinnedGames: [],
  hasMoreLibraryGames: false,
  isLoadingLibraryGames: false,
  isAwaitingGames: false,
  souvenirs: [],
  souvenirsTotal: 0,
  hasReachedSouvenirLimit: false,
  souvenirsHiddenReason: null,
  hasMoreSouvenirs: false,
  isLoadingSouvenirs: false,
  getUserSouvenirs: async () => false,
  loadMoreSouvenirs: async () => false,
  updateSouvenir: () => {},
  removeSouvenir: async () => {},
  loadedLibrarySortBy: null,
});

const { Provider } = userProfileContext;
export const { Consumer: UserProfileContextConsumer } = userProfileContext;

/** The only id hydraApi answers; every other profile is a Messapp friend. */
const LOCAL_USER_ID = "local";
const LIBRARY_PAGE_SIZE = 12;
const NOT_A_FRIEND = "Not a friend";

const DEFAULT_PROFILE_LIBRARY_FILTER = getProfileLibraryFilter("all");

export interface UserProfileContextProviderProps {
  children: React.ReactNode;
  userId: string;
}

export function UserProfileContextProvider({
  children,
  userId,
}: Readonly<UserProfileContextProviderProps>) {
  const { userDetails } = useAppSelector((state) => state.userDetails);
  const authUserId = userDetails?.id;

  const [userStats, setUserStats] = useState<UserStats | null>(null);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [libraryGames, setLibraryGames] = useState<UserGame[]>([]);
  const [pinnedGames, setPinnedGames] = useState<UserGame[]>([]);
  const [badges, setBadges] = useState<Badge[]>([]);
  const [heroBackground, setHeroBackground] = useState(
    DEFAULT_USER_PROFILE_BACKGROUND
  );
  const [selectedBackgroundImage, setSelectedBackgroundImage] = useState("");
  const [libraryPage, setLibraryPage] = useState(0);
  const [hasMoreLibraryGames, setHasMoreLibraryGames] = useState(true);
  const [isLoadingLibraryGames, setIsLoadingLibraryGames] = useState(false);
  const [isAwaitingGames, setIsAwaitingGames] = useState(false);
  const [souvenirs, setSouvenirs] = useState<ProfileSouvenir[]>([]);
  const [souvenirsTotal, setSouvenirsTotal] = useState(0);
  const [hasReachedSouvenirLimit, setHasReachedSouvenirLimit] = useState(false);
  const [souvenirsHiddenReason, setSouvenirsHiddenReason] =
    useState<SouvenirsHiddenReason>(null);
  const [isLoadingSouvenirs, setIsLoadingSouvenirs] = useState(false);
  const souvenirRequestIdRef = useRef(0);
  const [loadedLibrarySortBy, setLoadedLibrarySortBy] = useState<string | null>(
    null
  );
  const userStatsRequestIdRef = useRef(0);

  const isFriend = userId !== LOCAL_USER_ID;
  const friendRowsRef = useRef<Promise<LibraryRow[]> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // One read serves the profile, its stats and every library page.
  const getFriendRows = useCallback(() => {
    friendRowsRef.current ??= fetchFriendRows(userId).catch((error) => {
      friendRowsRef.current = null;
      throw error;
    });
    return friendRowsRef.current;
  }, [userId]);

  const isMe = userDetails?.id === userProfile?.id;

  const getHeroBackgroundFromImageUrl = async (imageUrl: string) => {
    const output = await average(imageUrl, { amount: 1, format: "hex" });

    return `linear-gradient(135deg, ${darkenColor(output as string, 0.5)}, ${darkenColor(output as string, 0.6, 0.5)})`;
  };

  const getBackgroundImageUrl = () => {
    if (selectedBackgroundImage && isMe)
      return `local:${selectedBackgroundImage}`;
    if (userProfile?.backgroundImageUrl) return userProfile.backgroundImageUrl;

    return "";
  };

  const { t, i18n } = useTranslation("user_profile");

  const { showErrorToast } = useToast();
  const navigate = useNavigate();

  const getUserStats = useCallback(
    async (filter = DEFAULT_PROFILE_LIBRARY_FILTER) => {
      const params = new URLSearchParams();
      appendProfileLibraryFilterParams(params, filter);

      const requestId = ++userStatsRequestIdRef.current;

      const request = isFriend
        ? getFriendRows().then((rows) => friendStats(rows, filter.shops))
        : window.electron.hydraApi.get<UserStats>(
            `/users/${userId}/stats?${params.toString()}`,
            { needsAuth: false }
          );

      request
        .then((stats) => {
          if (requestId !== userStatsRequestIdRef.current) return;

          setUserStats(stats);
        })
        .catch((error) => logger.error("Failed to load profile stats", error));
    },
    [userId, isFriend, getFriendRows]
  );

  const fetchLibraryPage = useCallback(
    async (
      page: number,
      sortBy: string | undefined,
      filter: ProfileLibraryFilter
    ) => {
      const skip = page * LIBRARY_PAGE_SIZE;

      if (isFriend) {
        return {
          library: friendLibraryPage(
            await getFriendRows(),
            filter.shops,
            sortBy,
            skip,
            LIBRARY_PAGE_SIZE
          ),
          pinnedGames: [],
        };
      }

      const params = new URLSearchParams();
      params.append("take", String(LIBRARY_PAGE_SIZE));
      params.append("skip", String(skip));
      appendProfileLibraryFilterParams(params, filter);
      if (sortBy) {
        params.append("sortBy", sortBy);
      }

      return window.electron.hydraApi.get<{
        library: UserGame[];
        pinnedGames: UserGame[];
      }>(`/users/${userId}/library?${params.toString()}`, { needsAuth: false });
    },
    [userId, isFriend, getFriendRows]
  );

  const getUserLibraryGames = useCallback(
    async (
      sortBy?: string,
      reset = true,
      filter = DEFAULT_PROFILE_LIBRARY_FILTER
    ) => {
      if (reset) {
        setLibraryPage(0);
        setHasMoreLibraryGames(true);
        setIsLoadingLibraryGames(true);
      }

      try {
        const response = await fetchLibraryPage(0, sortBy, filter);

        if (reset) {
          setLoadedLibrarySortBy(sortBy ?? null);
        }

        if (response) {
          setLibraryGames(response.library);
          setPinnedGames(response.pinnedGames);
          setHasMoreLibraryGames(response.library.length === LIBRARY_PAGE_SIZE);
        } else {
          setLibraryGames([]);
          setPinnedGames([]);
          setHasMoreLibraryGames(false);
        }
      } catch (error) {
        setLibraryGames([]);
        setPinnedGames([]);
        setHasMoreLibraryGames(false);
      } finally {
        setIsLoadingLibraryGames(false);
      }
    },
    [fetchLibraryPage]
  );

  const loadMoreLibraryGames = useCallback(
    async (
      sortBy?: string,
      filter = DEFAULT_PROFILE_LIBRARY_FILTER
    ): Promise<boolean> => {
      if (isLoadingLibraryGames || !hasMoreLibraryGames) {
        return false;
      }

      setIsLoadingLibraryGames(true);
      try {
        const nextPage = libraryPage + 1;
        const response = await fetchLibraryPage(nextPage, sortBy, filter);

        if (response && response.library.length > 0) {
          setLibraryGames((prev) => {
            const existingIds = new Set(prev.map((game) => game.objectId));
            const newGames = response.library.filter(
              (game) => !existingIds.has(game.objectId)
            );
            return [...prev, ...newGames];
          });
          setLibraryPage(nextPage);
          setHasMoreLibraryGames(response.library.length === LIBRARY_PAGE_SIZE);
          return true;
        } else {
          setHasMoreLibraryGames(false);
          return false;
        }
      } catch (error) {
        setHasMoreLibraryGames(false);
        return false;
      } finally {
        setIsLoadingLibraryGames(false);
      }
    },
    [fetchLibraryPage, libraryPage, hasMoreLibraryGames, isLoadingLibraryGames]
  );

  const fetchSouvenirsPage = useCallback(
    async (sortBy: SouvenirSort, skip: number) => {
      // Souvenirs are not shared with friends.
      if (isFriend) return null;

      const language = i18n.language.split("-")[0];
      const path = buildUserSouvenirsPath({
        userId,
        skip,
        sortBy,
        language,
      });

      return window.electron.hydraApi.get<SouvenirsResponse | null>(path, {
        needsAuth: Boolean(authUserId),
      });
    },
    [authUserId, i18n.language, isFriend, userId]
  );

  const getUserSouvenirs = useCallback(
    async (sortBy: SouvenirSort = "recent") => {
      const requestId = ++souvenirRequestIdRef.current;
      setIsLoadingSouvenirs(true);

      try {
        const response = await fetchSouvenirsPage(sortBy, 0);
        if (requestId !== souvenirRequestIdRef.current) return false;

        setSouvenirs(
          (response?.items ?? []).map((item) => normalizeProfileSouvenir(item))
        );
        setSouvenirsTotal(response?.total ?? 0);
        setHasReachedSouvenirLimit(response?.hasReachedLimit ?? false);
        setSouvenirsHiddenReason(response?.hiddenReason ?? null);
        return true;
      } catch {
        if (requestId !== souvenirRequestIdRef.current) return false;

        setSouvenirs([]);
        setSouvenirsTotal(0);
        setHasReachedSouvenirLimit(false);
        setSouvenirsHiddenReason(null);
        return false;
      } finally {
        if (requestId === souvenirRequestIdRef.current) {
          setIsLoadingSouvenirs(false);
        }
      }
    },
    [fetchSouvenirsPage]
  );

  const loadMoreSouvenirs = useCallback(
    async (sortBy: SouvenirSort = "recent") => {
      if (isLoadingSouvenirs || souvenirs.length >= souvenirsTotal) {
        return false;
      }

      const requestId = souvenirRequestIdRef.current;
      setIsLoadingSouvenirs(true);

      try {
        const response = await fetchSouvenirsPage(sortBy, souvenirs.length);
        if (requestId !== souvenirRequestIdRef.current || !response) {
          return false;
        }

        setSouvenirs((current) => {
          const existingKeys = new Set(
            current.map((souvenir) => getSouvenirKey(souvenir.id))
          );
          const nextItems = response.items
            .map((item) => normalizeProfileSouvenir(item))
            .filter(
              (souvenir) => !existingKeys.has(getSouvenirKey(souvenir.id))
            );

          return [...current, ...nextItems];
        });
        setSouvenirsTotal(response.total);
        setHasReachedSouvenirLimit(response.hasReachedLimit);
        setSouvenirsHiddenReason(response.hiddenReason);
        return true;
      } catch {
        return false;
      } finally {
        if (requestId === souvenirRequestIdRef.current) {
          setIsLoadingSouvenirs(false);
        }
      }
    },
    [fetchSouvenirsPage, isLoadingSouvenirs, souvenirs, souvenirsTotal]
  );

  const updateSouvenir = useCallback(
    (souvenirId: string, update: Partial<ProfileSouvenir>) => {
      const key = getSouvenirKey(souvenirId);

      setSouvenirs((current) =>
        current.map((souvenir) =>
          getSouvenirKey(souvenir.id) === key
            ? { ...souvenir, ...update }
            : souvenir
        )
      );
    },
    []
  );

  const removeSouvenir = useCallback(
    async (souvenirId: string) => {
      const key = getSouvenirKey(souvenirId);
      const requestId = souvenirRequestIdRef.current;

      setSouvenirs((current) =>
        current.filter((souvenir) => getSouvenirKey(souvenir.id) !== key)
      );
      setSouvenirsTotal((current) => Math.max(0, current - 1));

      try {
        const response = await fetchSouvenirsPage("recent", 0);
        if (requestId !== souvenirRequestIdRef.current || !response) return;

        setHasReachedSouvenirLimit(response.hasReachedLimit);
      } catch {
        // Keep the last server-provided value until the next successful refresh.
      }
    },
    [fetchSouvenirsPage]
  );

  const showProfile = useCallback((profile: UserProfile) => {
    setUserProfile(profile);

    if (profile.profileImageUrl) {
      getHeroBackgroundFromImageUrl(profile.profileImageUrl).then((color) =>
        setHeroBackground(color)
      );
    }
  }, []);

  const loadGames = useCallback(() => {
    const storedFilter = getProfileLibraryFilter(readStoredProfilePlatform());

    getUserStats(storedFilter);

    getUserLibraryGames(readStoredProfileSort(), true, storedFilter);
  }, [getUserStats, getUserLibraryGames]);

  /** Shows what this device already knows, then what the server says now. */
  const loadFriendProfile = useCallback(
    async (known: LibraryRow[] | undefined) => {
      const myId = await currentUserId();
      const find = (friends: FriendRow[]) =>
        friends.find(
          (row) =>
            row.profile.id === userId && row.friendship.status === "accepted"
        );

      const saved = myId ? find(readFriendsCache(myId)) : undefined;
      setIsAwaitingGames(!known);
      if (saved) showProfile(toFriendProfile(saved, known ?? []));

      try {
        const [friends, rows] = await Promise.all([
          myId ? fetchFriends(myId) : [],
          known ? fetchFriendRows(userId) : getFriendRows(),
        ]);
        const friend = find(friends);
        if (!friend) throw new Error(NOT_A_FRIEND);
        showProfile(toFriendProfile(friend, rows));
        setIsAwaitingGames(false);

        if (known && JSON.stringify(known) !== JSON.stringify(rows)) {
          friendRowsRef.current = Promise.resolve(rows);
          loadGames();
        }
      } catch (error) {
        const isGone = error instanceof Error && error.message === NOT_A_FRIEND;
        // Without known games the page would claim that there are none.
        if (!saved || !known || isGone) throw error;
        // The saved profile stays on screen when only the network failed.
        logger.error("Failed to refresh a friend's profile", error);
      }
    },
    [userId, getFriendRows, showProfile, loadGames]
  );

  const getUserProfile = useCallback(async () => {
    const known = isFriend ? knownFriendRows(userId) : undefined;
    friendRowsRef.current = known ? Promise.resolve(known) : null;
    loadGames();
    void getUserSouvenirs(readStoredSouvenirSort());

    const profileParams = new URLSearchParams();
    profileParams.append("shop", "steam");
    profileParams.append("shop", "launchbox");

    const request = isFriend
      ? loadFriendProfile(known)
      : window.electron.hydraApi
          .get<UserProfile>(`/users/${userId}?${profileParams.toString()}`, {
            needsAuth: false,
          })
          .then(showProfile);

    return request.catch((error) => {
      logger.error("Failed to load profile", error);
      if (!isMountedRef.current) return;
      showErrorToast(t("user_not_found"));
      navigate(-1);
    });
  }, [
    navigate,
    loadGames,
    getUserSouvenirs,
    showErrorToast,
    showProfile,
    loadFriendProfile,
    isFriend,
    userId,
    t,
  ]);

  const getBadges = useCallback(async () => {
    const language = i18n.language.split("-")[0];
    const params = new URLSearchParams({ locale: language });

    const badges = await window.electron.hydraApi.get<Badge[]>(
      `/badges?${params.toString()}`,
      { needsAuth: false }
    );
    setBadges(ensureArray<Badge>(badges, "/badges"));
  }, [i18n]);

  useEffect(() => {
    getUserProfile();
    getBadges();
  }, [
    getUserProfile,
    getBadges,
    authUserId,
    userId,
    // A restore after sign-in can land while the page is open.
    userDetails?.profileImageUrl,
    userDetails?.backgroundImageUrl,
  ]);

  return (
    <Provider
      value={{
        userProfile,
        heroBackground,
        isMe,
        getUserProfile,
        getUserStats,
        getUserLibraryGames,
        loadMoreLibraryGames,
        setSelectedBackgroundImage,
        backgroundImage: getBackgroundImageUrl(),
        userStats,
        badges,
        libraryGames,
        pinnedGames,
        hasMoreLibraryGames,
        isLoadingLibraryGames,
        isAwaitingGames,
        souvenirs,
        souvenirsTotal,
        hasReachedSouvenirLimit,
        souvenirsHiddenReason,
        hasMoreSouvenirs: souvenirs.length < souvenirsTotal,
        isLoadingSouvenirs,
        getUserSouvenirs,
        loadMoreSouvenirs,
        updateSouvenir,
        removeSouvenir,
        loadedLibrarySortBy,
      }}
    >
      {children}
    </Provider>
  );
}
