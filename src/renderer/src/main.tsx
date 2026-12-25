import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "framer-motion";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { Provider } from "react-redux";
import LanguageDetector from "i18next-browser-languagedetector";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";

import "@fontsource/figtree/400.css";
import "@fontsource/figtree/500.css";
import "@fontsource/figtree/600.css";
import "@fontsource/figtree/700.css";
import "@fontsource/outfit/400.css";
import "@fontsource/outfit/500.css";
import "@fontsource/outfit/600.css";

import "react-loading-skeleton/dist/skeleton.css";
import "react-tooltip/dist/react-tooltip.css";

import { CollectionContextMenuProvider } from "@renderer/context";
import { GameOptionsModalProvider } from "@renderer/context/game-options-modal/game-options-modal.context";

import { App } from "./app";

import { store } from "./store";
import { loadPreset } from "./themes";

import { localeBackend, localeInitOptions } from "@locales";

import { logger } from "./logger";
import { isMobile } from "./helpers";
import { addCookieInterceptor } from "./cookies";
import { clearStateFromPreviousSession } from "./session-state";
import { ErrorBoundary } from "./components/error-boundary/error-boundary";
import { pageLoaders } from "./page-loaders";
import { levelDBService } from "./services/leveldb.service";
const GameDetails = lazy(pageLoaders.gameDetails);
const Settings = lazy(pageLoaders.settings);
const Friends = lazy(pageLoaders.friends);
const ModManager = lazy(pageLoaders.modManager);
const SignIn = lazy(pageLoaders.signIn);
const Profile = lazy(pageLoaders.profile);
const Achievements = lazy(pageLoaders.achievements);
const ThemeEditor = lazy(() => import("./pages/theme-editor/theme-editor"));
const Notifications = lazy(pageLoaders.notifications);
const Stats = lazy(pageLoaders.stats);
const Screenshots = lazy(pageLoaders.screenshots);
const Wishlist = lazy(pageLoaders.wishlist);
const AchievementNotification = lazy(() =>
  import("./pages/achievements/notification/achievement-notification").then(
    (m) => ({ default: m.AchievementNotification })
  )
);
import { AchievementNotificationOverlay } from "./components/achievements/notification/achievement-notification-overlay";
const GameLauncher = lazy(() => import("./pages/game-launcher/game-launcher"));
const Overlay = lazy(() => import("./pages/overlay/overlay"));
const Hud = lazy(() => import("./pages/overlay/hud"));
const PinnedScreen = lazy(() => import("./pages/overlay/pinned-screen"));
const RetroAchievementsConnectionWindow = lazy(
  () =>
    import(
      "./pages/retroachievements-connection-window/retroachievements-connection-window"
    )
);
const BigPictureApp = lazy(() => import("../../big-picture/src/app"));
const BigPictureCatalogue = lazy(
  () => import("../../big-picture/src/pages/catalogue/catalogue")
);
const BigPictureComponentLab = lazy(
  () => import("../../big-picture/src/pages/component-lab/component-lab")
);
const BigPictureDownloads = lazy(
  () => import("../../big-picture/src/pages/downloads/downloads")
);
const BigPictureHome = lazy(
  () => import("../../big-picture/src/pages/home/home")
);
const BigPictureSettings = lazy(
  () => import("../../big-picture/src/pages/settings/settings")
);
const BigPictureLibrary = lazy(
  () => import("../../big-picture/src/pages/library/page")
);
const BigPictureGame = lazy(
  () => import("../../big-picture/src/pages/game/game")
);
const BigPictureGameAchievements = lazy(
  () =>
    import("../../big-picture/src/pages/game-achievements/game-achievements")
);
const BigPictureProfile = lazy(
  () => import("../../big-picture/src/pages/profile/profile")
);

console.log = logger.log;

globalThis.addEventListener("unhandledrejection", (event) => {
  logger.error("Unhandled promise rejection", event.reason);
});

globalThis.addEventListener("error", (event) => {
  logger.error("Uncaught error", event.error ?? event.message);
});

const isStaging = await globalThis.electron.isStaging();
addCookieInterceptor(isStaging);

await clearStateFromPreviousSession();

const syncDocumentLanguage = (language: string) => {
  document.documentElement.lang = language;
  document.documentElement.dir = i18n.dir(language);
};

await i18n
  .use(localeBackend)
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    ...localeInitOptions,
    fallbackLng: "en",
    interpolation: {
      escapeValue: false,
    },
  });

// i18next has Intl parse a code like "en-US" several times for every string it looks up.
const { languageUtils } = i18n.services;
const formatCode = languageUtils.formatLanguageCode.bind(languageUtils);
const formattedCodes = new Map<string, string>();
languageUtils.formatLanguageCode = (code: string) => {
  let formatted = formattedCodes.get(code);
  if (formatted === undefined) {
    formatted = formatCode(code) as string;
    formattedCodes.set(code, formatted);
  }
  return formatted;
};

const userPreferences = (await levelDBService.get(
  "userPreferences",
  null,
  "json"
)) as { language?: string } | null;

if (userPreferences?.language) {
  await i18n.changeLanguage(userPreferences.language);
} else {
  globalThis.electron.updateUserPreferences({ language: i18n.language });
}

syncDocumentLanguage(i18n.language);
i18n.on("languageChanged", syncDocumentLanguage);

// Every BrowserWindow runs its own renderer with its own i18n instance, so a
// language change must be applied per-window. Subscribe here (the shared entry
// for all routes) so detached windows — friends, game-launcher, etc. — react
// too, not just the routes mounted under <App />.
globalThis.electron.onUserPreferencesUpdated((preferences) => {
  if (preferences?.language && preferences.language !== i18n.language) {
    i18n.changeLanguage(preferences.language).catch((error) => {
      console.error("Failed to change language", error);
    });
  }
});

// Pairs with html.no-backdrop-blur in app.scss (WebKitGTK scroll deadlock). Android too:
// blur over a scrolling page costs WebView a full repaint per frame.
if (window.electron.platform === "linux" || isMobile) {
  document.documentElement.classList.add("no-backdrop-blur");
}

// Pairs with html.is-mobile in app.scss and nav-dock.scss.
if (isMobile) document.documentElement.classList.add("is-mobile");

loadPreset();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Provider store={store}>
      <ErrorBoundary>
        <MotionConfig reducedMotion="user">
          <HashRouter>
            <CollectionContextMenuProvider>
              <GameOptionsModalProvider>
                <AchievementNotificationOverlay />
                <Suspense fallback={null}>
                  <Routes>
                    <Route element={<App />}>
                      {/* "/", "/library" and "/downloads" are rendered keep-alive
                      by <App />, not through the Outlet. The catalogue is part of Home. */}
                      <Route path="/" element={null} />
                      <Route
                        path="/catalogue"
                        element={
                          <Navigate to="/" replace state={{ browse: true }} />
                        }
                      />
                      <Route path="/library" element={null} />
                      <Route path="/downloads" element={null} />
                      <Route path="/friends" element={<Friends />} />
                      <Route path="/mods" element={<ModManager />} />
                      <Route path="/sign-in" element={<SignIn />} />
                      <Route
                        path="/game/:shop/:objectId"
                        element={<GameDetails />}
                      />
                      <Route path="/settings" element={<Settings />} />
                      <Route path="/profile/:userId" element={<Profile />} />
                      <Route path="/achievements" element={<Achievements />} />
                      <Route
                        path="/notifications"
                        element={<Notifications />}
                      />
                      <Route path="/stats" element={<Stats />} />
                      <Route path="/screenshots" element={<Screenshots />} />
                      <Route path="/wishlist" element={<Wishlist />} />
                    </Route>

                    <Route path="/theme-editor" element={<ThemeEditor />} />
                    <Route
                      path="/achievement-notification"
                      element={<AchievementNotification />}
                    />
                    <Route path="/game-launcher" element={<GameLauncher />} />
                    <Route path="/overlay" element={<Overlay />} />
                    <Route path="/hud" element={<Hud />} />
                    <Route path="/pinned-screen" element={<PinnedScreen />} />
                    <Route
                      path="/retroachievements-connection"
                      element={<RetroAchievementsConnectionWindow />}
                    />

                    <Route path="/big-picture" element={<BigPictureApp />}>
                      <Route index element={<BigPictureHome />} />
                      <Route
                        path="catalogue"
                        element={<BigPictureCatalogue />}
                      />
                      <Route
                        path="component-lab"
                        element={<BigPictureComponentLab />}
                      />
                      <Route
                        path="downloads"
                        element={<BigPictureDownloads />}
                      />
                      <Route path="settings" element={<BigPictureSettings />} />
                      <Route path="library" element={<BigPictureLibrary />} />
                      <Route
                        path="profile/:userId?"
                        element={<BigPictureProfile />}
                      />
                      <Route
                        path="game/:shop/:objectId"
                        element={<BigPictureGame />}
                      />
                      <Route
                        path="game/:shop/:objectId/achievements"
                        element={<BigPictureGameAchievements />}
                      />
                    </Route>
                  </Routes>
                </Suspense>
              </GameOptionsModalProvider>
            </CollectionContextMenuProvider>
          </HashRouter>
        </MotionConfig>
      </ErrorBoundary>
    </Provider>
  </React.StrictMode>
);
