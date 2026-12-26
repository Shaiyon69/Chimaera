import { LogoArt } from "@renderer/components/game-art/logo-art";
import { setHeaderTitle } from "@renderer/features";
import { useAppDispatch, useUserDetails } from "@renderer/hooks";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  buildGameDetailsPath,
  formatDownloadProgress,
  isGameCompleted,
} from "@renderer/helpers";
import {
  LockIcon,
  PersonIcon,
  SearchIcon,
  TrophyIcon,
} from "@primer/octicons-react";
import { gameDetailsContext } from "@renderer/context";
import type { ComparedAchievements } from "@types";
import { Link, ProgressBar } from "@renderer/components";
import { ComparedAchievementList } from "./compared-achievement-list";
import { AchievementList } from "./achievement-list";
import { SHOW_ACHIEVEMENT_POINTS, iconImage } from "@shared";
import { AchievementPanel } from "./achievement-panel";
import { ComparedAchievementPanel } from "./compared-achievement-panel";
import { RetroAchievementsConnectBanner } from "@renderer/components/retro-achievements-connect-banner/retro-achievements-connect-banner";
import { tintFor } from "@renderer/pages/library/library-game-row";
import { LibrarySelect } from "@renderer/pages/library/library-select";
import {
  hasRarity,
  viewAchievements,
  type AchievementFilter,
  type AchievementSort,
} from "./achievement-view";
import "./achievements-content.scss";

interface UserInfo {
  id: string;
  displayName: string;
  profileImageUrl: string | null;
  totalAchievementCount: number;
  unlockedAchievementCount: number;
}

interface AchievementsContentProps {
  otherUser: UserInfo | null;
  comparedAchievements: ComparedAchievements | null;
}

interface AchievementSummaryProps {
  user: UserInfo;
  isComparison?: boolean;
}

function AchievementSummary({ user, isComparison }: AchievementSummaryProps) {
  const { t } = useTranslation("achievement");
  const { userDetails, hasActiveSubscription } = useUserDetails();

  const getProfileImage = (
    user: Pick<UserInfo, "profileImageUrl" | "displayName">
  ) => {
    return (
      <div className="achievements-content__profile-avatar">
        {user.profileImageUrl ? (
          <img
            className="achievements-content__profile-avatar"
            src={user.profileImageUrl}
            alt={user.displayName}
          />
        ) : (
          <PersonIcon size={24} />
        )}
      </div>
    );
  };

  if (isComparison && userDetails?.id == user.id && !hasActiveSubscription) {
    return (
      <div className="achievements-content__comparison">
        <div className="achievements-content__comparison__container">
          <LockIcon size={24} />
          <h3>{t("subscription_needed")}</h3>
        </div>
        <div className="achievements-content__comparison__blured-avatar">
          {getProfileImage(user)}
          <h1>{user.displayName}</h1>
        </div>
      </div>
    );
  }

  const isCompleted = isGameCompleted(
    user.totalAchievementCount,
    user.unlockedAchievementCount
  );

  return (
    <div className="achievements-content__user-summary">
      {getProfileImage(user)}
      <div className="achievements-content__user-summary__container">
        <h1>{user.displayName}</h1>
        <div className="achievements-content__user-summary__container__stats">
          <div className="achievements-content__user-summary__container__stats__trophy-count">
            {!isCompleted && <TrophyIcon size={13} />}
            <span>
              {user.unlockedAchievementCount} / {user.totalAchievementCount}
            </span>
          </div>

          <span
            className={`achievements-content__user-summary__container__stats__percentage${isCompleted ? " achievements-content__user-summary__container__stats__percentage--completed" : ""}`}
          >
            {isCompleted ? (
              <TrophyIcon size={13} />
            ) : (
              formatDownloadProgress(
                user.totalAchievementCount > 0
                  ? user.unlockedAchievementCount / user.totalAchievementCount
                  : 0
              )
            )}
          </span>
        </div>
        <ProgressBar
          now={user.unlockedAchievementCount}
          max={user.totalAchievementCount}
          label={t("achievement_progress", {
            unlockedCount: user.unlockedAchievementCount,
            totalCount: user.totalAchievementCount,
          })}
          completed={isCompleted}
          trackClassName="achievements-content__user-summary__container__stats__progress-track"
          barClassName="achievements-content__user-summary__container__stats__progress-bar"
        />
      </div>
    </div>
  );
}

export function AchievementsContent({
  otherUser,
  comparedAchievements,
}: AchievementsContentProps) {
  const heroRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isHeaderStuck, setIsHeaderStuck] = useState(false);

  const { gameTitle, objectId, shop, game, shopDetails, achievements } =
    useContext(gameDetailsContext);

  const dispatch = useAppDispatch();

  const { userDetails, hasActiveSubscription } = useUserDetails();
  const { t } = useTranslation("achievement");
  const [filter, setFilter] = useState<AchievementFilter>("all");
  const [sort, setSort] = useState<AchievementSort>("default");
  const [query, setQuery] = useState("");
  const sorts: AchievementSort[] = hasRarity(achievements ?? [])
    ? ["default", "rarest", "name"]
    : ["default", "name"];
  const unlockedCount = (achievements ?? []).filter((a) => a.unlocked).length;
  const totalCount = achievements?.length ?? 0;
  const shownAchievements = useMemo(
    () => viewAchievements(achievements ?? [], filter, sort, query),
    [achievements, filter, sort, query]
  );
  useEffect(() => {
    dispatch(setHeaderTitle(gameTitle));
  }, [dispatch, gameTitle]);

  const heroImage =
    game?.customHeroImageUrl || shopDetails?.assets?.libraryHeroImageUrl || "";

  const logoImage =
    game?.customLogoImageUrl || shopDetails?.assets?.logoImageUrl || "";

  const onScroll: React.UIEventHandler<HTMLElement> = (event) => {
    const heroHeight = heroRef.current?.clientHeight ?? 150;

    const scrollY = (event.target as HTMLDivElement).scrollTop;
    if (scrollY >= heroHeight && !isHeaderStuck) {
      setIsHeaderStuck(true);
    }

    if (scrollY <= heroHeight && isHeaderStuck) {
      setIsHeaderStuck(false);
    }
  };

  const getProfileImage = (
    user: Pick<UserInfo, "profileImageUrl" | "displayName">
  ) => {
    return (
      <div className="achievements-content__comparison__small-avatar">
        {user.profileImageUrl ? (
          <img
            className="achievements-content__comparison__small-avatar"
            src={user.profileImageUrl}
            alt={user.displayName}
          />
        ) : (
          <PersonIcon size={24} />
        )}
      </div>
    );
  };

  if (!objectId || !shop || !gameTitle || !userDetails) return null;

  return (
    <div className="achievements-content__achievements-list">
      <section
        ref={containerRef}
        onScroll={onScroll}
        className="achievements-content__achievements-list__section"
      >
        {!otherUser && (
          <>
            <div className="achievements-hero">
              <span
                className="achievements-hero__badge"
                style={{
                  background: tintFor(gameTitle)[0],
                  color: tintFor(gameTitle)[1],
                }}
                aria-hidden="true"
              >
                {game?.customIconUrl || game?.iconUrl ? (
                  <img
                    src={iconImage(game.customIconUrl || game.iconUrl!, 64)}
                    alt=""
                  />
                ) : (
                  gameTitle.trim().charAt(0).toUpperCase()
                )}
              </span>
              <div className="achievements-hero__main">
                <div className="achievements-hero__heading">
                  <Link
                    className="achievements-hero__title"
                    to={buildGameDetailsPath({
                      shop,
                      objectId,
                      title: gameTitle,
                    })}
                  >
                    {gameTitle}
                  </Link>
                  <span className="achievements-hero__count">
                    {t("unlocked_of", {
                      unlocked: unlockedCount,
                      count: totalCount,
                    })}
                  </span>
                </div>
                <ProgressBar
                  now={unlockedCount}
                  max={totalCount}
                  label={t("achievement_progress", {
                    unlockedCount,
                    totalCount,
                  })}
                  completed={isGameCompleted(totalCount, unlockedCount)}
                  trackClassName="achievements-hero__track"
                  barClassName="achievements-hero__bar"
                />
              </div>
              <div className="achievements-hero__stat">
                <span className="achievements-hero__percent">
                  {totalCount > 0
                    ? Math.round((unlockedCount / totalCount) * 100)
                    : 0}
                  %
                </span>
                <span className="achievements-hero__left">
                  {t("left_to_unlock", { count: totalCount - unlockedCount })}
                </span>
              </div>
            </div>

            <div
              className="achievements-filters"
              role="group"
              aria-label={t("filter_label")}
            >
              {(
                [
                  ["all", totalCount],
                  ["unlocked", unlockedCount],
                  ["locked", totalCount - unlockedCount],
                ] as const
              ).map(([id, count]) => (
                <button
                  key={id}
                  type="button"
                  className={`achievements-filters__chip ${filter === id ? "achievements-filters__chip--on" : ""}`}
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                >
                  {t(`filter_${id}`)}
                  <span className="achievements-filters__count">{count}</span>
                </button>
              ))}
              <div className="achievements-filters__tools">
                <label className="achievements-filters__search">
                  <SearchIcon size={14} />
                  <input
                    type="search"
                    placeholder={t("search")}
                    aria-label={t("search")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <LibrarySelect
                  value={sort}
                  options={sorts.map((value) => ({
                    value,
                    label: t(`sort_${value}`),
                  }))}
                  onChange={(value) => setSort(value as AchievementSort)}
                  ariaLabel={`${t("sort_label")}: ${t(`sort_${sort}`)}`}
                />
              </div>
            </div>
          </>
        )}

        {otherUser && (
          <div className="achievements-content__achievements-list__section__container">
            <div className="achievements-content__achievements-list__section__container__banner">
              {heroImage && (
                <img
                  src={heroImage}
                  className="achievements-content__achievements-list__section__container__banner-background"
                  alt=""
                  aria-hidden="true"
                  loading="lazy"
                />
              )}
              <div
                ref={heroRef}
                className="achievements-content__achievements-list__section__container__hero"
              >
                <div className="achievements-content__achievements-list__section__container__hero__content">
                  <Link
                    to={buildGameDetailsPath({
                      shop,
                      objectId,
                      title: gameTitle,
                    })}
                  >
                    {logoImage ? (
                      <LogoArt
                        sources={[logoImage]}
                        className="achievements-content__achievements-list__section__container__hero__content__game-logo"
                        alt={gameTitle}
                      />
                    ) : (
                      <span className="achievements-content__achievements-list__section__container__hero__content__game-title">
                        {gameTitle}
                      </span>
                    )}
                  </Link>
                </div>
              </div>

              <div className="achievements-content__achievements-list__section__container__achievements-summary-wrapper">
                <AchievementSummary
                  user={{
                    ...userDetails,
                    totalAchievementCount: comparedAchievements
                      ? comparedAchievements.owner.totalAchievementCount
                      : achievements!.length,
                    unlockedAchievementCount: comparedAchievements
                      ? comparedAchievements.owner.unlockedAchievementCount
                      : achievements!.filter(
                          (achievement) => achievement.unlocked
                        ).length,
                  }}
                  isComparison={otherUser !== null}
                />

                {otherUser && <AchievementSummary user={otherUser} />}
              </div>
            </div>
          </div>
        )}

        {otherUser && (
          <div
            className={`achievements-content__achievements-list__section__table-header ${isHeaderStuck ? "achievements-content__achievements-list__section__table-header--stuck" : ""}`}
          >
            <div
              className={`achievements-content__achievements-list__section__table-header__container ${hasActiveSubscription ? "achievements-content__achievements-list__section__table-header__container--has-active-subscription" : "achievements-content__achievements-list__section__table-header__container--has-no-active-subscription"}`}
            >
              <div></div>
              {hasActiveSubscription && (
                <div className="achievements-content__achievements-list__section__table-header__container__user-avatar">
                  {getProfileImage({ ...userDetails })}
                </div>
              )}
              <div className="achievements-content__achievements-list__section__table-header__container__other-user-avatar">
                {getProfileImage(otherUser)}
              </div>
            </div>
          </div>
        )}

        <RetroAchievementsConnectBanner />

        {otherUser ? (
          <>
            {SHOW_ACHIEVEMENT_POINTS && (
              <ComparedAchievementPanel achievements={comparedAchievements!} />
            )}
            <ComparedAchievementList achievements={comparedAchievements!} />
          </>
        ) : (
          <>
            {SHOW_ACHIEVEMENT_POINTS && (
              <AchievementPanel achievements={achievements!} />
            )}
            {totalCount > 0 && shownAchievements.length === 0 && (
              <p className="achievements-filters__empty" role="status">
                {t("no_matches")}
              </p>
            )}
            <AchievementList achievements={shownAchievements} />
          </>
        )}
      </section>
    </div>
  );
}
