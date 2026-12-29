import { useTranslation } from "react-i18next";
import {
  SettingsContextConsumer,
  SettingsContextProvider,
} from "@renderer/context";
import { SettingsProfileData } from "./settings-profile-data";
import { useUserDetails } from "@renderer/hooks";
import {
  isAndroidApp,
  isWebsite,
  keepsViewInUrl,
  useMobileLayout,
} from "@renderer/device";
import { Fragment, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  SettingsMobileFooter,
  SettingsMobileProfile,
  tile,
} from "./settings-mobile-list";
import "./settings.scss";
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Download,
  Gamepad2,
  Layers,
  Link2,
  Palette,
  Play,
  Plug,
  ShieldCheck,
  SlidersHorizontal,
  Tv,
  UserCog,
} from "lucide-react";
import { SettingsContextGeneral } from "./settings-context-general";
import { SettingsAppearance } from "./appearance";
import { SettingsContextDownloads } from "./settings-context-downloads";
import { SettingsContextDownloadSources } from "./settings-context-download-sources";
import { SettingsContextNotifications } from "./settings-context-notifications";
import { SettingsContextContentGameplay } from "./settings-context-content-gameplay";
import { SettingsContextIntegrations } from "./settings-context-integrations";
import { SettingsContextCompatibility } from "./settings-context-compatibility";
import { SettingsContextBigPicture } from "./settings-context-big-picture";
import { SettingsAdmin } from "./admin/settings-admin";
import { useIsAdmin } from "./admin/use-is-admin";
import { SettingsContextEmulation } from "./emulation/settings-context-emulation";

// A phone runs no PC games: no downloads page, Big Picture, Wine or emulators to set up.
const MOBILE_HIDDEN = new Set([
  "downloads",
  "download_sources",
  "big_picture",
  "compatibility",
  "emulation",
]);

export default function Settings() {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("settings");

  const { userDetails } = useUserDetails();
  const isAdmin = useIsAdmin();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Phone: a list of sections first, like a messenger app; one opens as its own page.
  // It lives in the URL so Android's back gesture returns to the list.
  const mobileSectionOpen =
    searchParams.has("section") || searchParams.has("tab");

  const allCategories = useMemo(
    () => [
      {
        id: "general" as const,
        label: t("general"),
        icon: tile(SlidersHorizontal, "#9fb3c8"),
        group: "general" as const,
      },
      {
        id: "appearance" as const,
        label: t("appearance"),
        icon: tile(Palette, "#e8c77d"),
        group: "general" as const,
      },
      {
        id: "notifications" as const,
        label: t("notifications"),
        icon: tile(Bell, "#e5676f"),
        group: "general" as const,
      },
      {
        id: "account_privacy" as const,
        label: t("profile_data_title"),
        icon: tile(ShieldCheck, "#7fa7e0"),
        group: "general" as const,
      },
      {
        id: "big_picture" as const,
        label: t("big_picture"),
        icon: tile(Tv, "#adc6ff"),
        group: "general" as const,
      },
      ...(isAdmin
        ? [
            {
              id: "admin" as const,
              label: t("admin"),
              icon: tile(UserCog, "#9fb3c8"),
              group: "general" as const,
            },
          ]
        : []),
      {
        id: "downloads" as const,
        label: t("downloads"),
        icon: tile(Download, "#4fd1b0"),
        group: "library" as const,
      },
      {
        id: "download_sources" as const,
        label: t("download_sources"),
        icon: tile(Link2, "#9fb3c8"),
        group: "library" as const,
      },
      {
        id: "content_gameplay" as const,
        label: t("content_gameplay"),
        icon: tile(Play, "#e8c77d"),
        group: "library" as const,
      },
      {
        id: "integrations" as const,
        label: t("integrations"),
        icon: tile(Plug, "#adc6ff"),
        group: "library" as const,
      },
      {
        id: "compatibility" as const,
        label: t("compatibility"),
        icon: tile(Layers, "#e0e0e0"),
        group: "games" as const,
      },
      {
        id: "emulation" as const,
        label: t("emulation"),
        icon: tile(Gamepad2, "#f2a7c3"),
        group: "classics" as const,
      },
    ],
    [t, userDetails, isAdmin]
  );
  const categories = isAndroidApp
    ? allCategories.filter(({ id }) => !MOBILE_HIDDEN.has(id))
    : allCategories;

  return (
    <SettingsContextProvider>
      <SettingsContextConsumer>
        {({ currentCategoryId, setCurrentCategoryId, appearance }) => {
          const currentCategory =
            categories.find(
              (category) =>
                category.id ===
                ((keepsViewInUrl && searchParams.get("section")) ||
                  currentCategoryId)
            ) ?? categories[0];
          const selectedCategoryId = currentCategory.id;

          const renderCategory = () => {
            if (selectedCategoryId === "general") {
              return <SettingsContextGeneral />;
            }

            if (selectedCategoryId === "appearance") {
              return <SettingsAppearance appearance={appearance} />;
            }

            if (selectedCategoryId === "downloads") {
              return <SettingsContextDownloads />;
            }

            if (selectedCategoryId === "download_sources") {
              return <SettingsContextDownloadSources />;
            }

            if (selectedCategoryId === "notifications") {
              return <SettingsContextNotifications />;
            }

            if (selectedCategoryId === "content_gameplay") {
              return <SettingsContextContentGameplay />;
            }

            if (selectedCategoryId === "integrations") {
              return <SettingsContextIntegrations />;
            }

            if (selectedCategoryId === "compatibility") {
              return <SettingsContextCompatibility />;
            }

            if (selectedCategoryId === "big_picture") {
              return <SettingsContextBigPicture />;
            }

            if (selectedCategoryId === "emulation") {
              return <SettingsContextEmulation />;
            }

            if (selectedCategoryId === "admin") {
              return <SettingsAdmin />;
            }

            return <SettingsProfileData />;
          };

          return (
            <section className="settings__container">
              <div
                className={`settings__content ${
                  mobileLayout
                    ? mobileSectionOpen
                      ? "settings__content--section"
                      : "settings__content--list"
                    : ""
                }`}
              >
                <aside className="settings__sidebar">
                  {mobileLayout && <SettingsMobileProfile />}
                  {categories.map((category, index) => {
                    const prevGroup =
                      index > 0 ? categories[index - 1].group : undefined;
                    const currentGroup = category.group;
                    const showGroupHeader = currentGroup !== prevGroup;

                    return (
                      <Fragment key={category.id}>
                        {showGroupHeader && (
                          <div className="settings__sidebar-group">
                            <span className="settings__sidebar-group-label">
                              {t(`${currentGroup}_group`)}
                            </span>
                            <div className="settings__sidebar-divider" />
                          </div>
                        )}
                        <button
                          type="button"
                          className={`settings__sidebar-button ${
                            currentCategory.id === category.id
                              ? "settings__sidebar-button--active"
                              : ""
                          }`}
                          onClick={() => {
                            // On the website only the URL counts, or Back would stay here.
                            if (!isWebsite) setCurrentCategoryId(category.id);
                            if (keepsViewInUrl) {
                              setSearchParams(
                                { section: category.id },
                                { replace: mobileSectionOpen }
                              );
                            }
                          }}
                        >
                          <span className="settings__sidebar-button-icon">
                            {category.icon}
                          </span>
                          <span className="settings__sidebar-button-label">
                            {category.label}
                          </span>
                          {mobileLayout && (
                            <ChevronRight
                              className="settings__sidebar-chevron"
                              size={18}
                              aria-hidden
                            />
                          )}
                        </button>
                      </Fragment>
                    );
                  })}
                  {mobileLayout && <SettingsMobileFooter />}
                </aside>

                <div key={selectedCategoryId} className="settings__panel">
                  {mobileLayout ? (
                    <div className="settings__panel-header">
                      <button
                        type="button"
                        className="settings__back"
                        aria-label={t("back_to_settings")}
                        onClick={() => navigate(-1)}
                      >
                        <ArrowLeft size={20} />
                      </button>
                      <h2>{currentCategory.label}</h2>
                    </div>
                  ) : (
                    selectedCategoryId !== "emulation" && (
                      <h2>{currentCategory.label}</h2>
                    )
                  )}
                  {renderCategory()}
                </div>
              </div>
            </section>
          );
        }}
      </SettingsContextConsumer>
    </SettingsContextProvider>
  );
}
