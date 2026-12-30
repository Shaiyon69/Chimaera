import { MotionConfig } from "framer-motion";
import { useTranslation } from "react-i18next";
import { Provider } from "react-redux";
import {
  HashRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

import "@fontsource/figtree/500.css";
import "@fontsource/figtree/700.css";
import "@fontsource/outfit/400.css";
import "@fontsource/outfit/600.css";
import "react-loading-skeleton/dist/skeleton.css";
import "@renderer/app.scss";
import "@renderer/components/header/header.scss";
import { NavDock, Toast } from "@renderer/components";
import { closeToast } from "@renderer/features";
import { useAppDispatch, useAppSelector } from "@renderer/hooks";
import { CallWindow } from "@renderer/pages/friends/call-window";
import Friends from "@renderer/pages/friends/friends";
import { useChatSetup } from "@renderer/pages/friends/messapp/e2ee-chat";
import { usePresenceBroadcast } from "@renderer/pages/friends/messapp/presence";
import { useMessappUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { store } from "@renderer/store";
import { useCallPage } from "./call-page";
import { NotificationsNotice, useNotifications } from "./notifications";
import { OldMessagesNotice, useOldMessagesCheck } from "./old-messages";
import { Settings } from "./settings";

function Frame() {
  const { t } = useTranslation("sidebar");
  const toast = useAppSelector((state) => state.toast);
  const dispatch = useAppDispatch();
  const onSettings = useLocation().pathname === "/settings";
  const userId = useMessappUserId();
  usePresenceBroadcast(userId, null);
  useChatSetup(userId);
  useOldMessagesCheck(userId);
  useCallPage();
  useNotifications(userId);

  return (
    <>
      <main className="shell">
        <NavDock />
        <article className="container">
          <h1 className="header__title">
            {t(onSettings ? "settings" : "friends")}
          </h1>
          {/* A page puts its search here. */}
          <header className="header">
            <div id="header-search-slot" className="header__search-slot" />
          </header>
          <section className="container__content">
            <Outlet />
          </section>
        </article>
      </main>
      <CallWindow userId={userId} />
      <Toast {...toast} onClose={() => dispatch(closeToast())} />
    </>
  );
}

/** Everything after sign-in. A page exists on the website only when it has a route here. */
export function Shell() {
  return (
    <Provider store={store}>
      <MotionConfig reducedMotion="user">
        <HashRouter>
          <Routes>
            <Route element={<Frame />}>
              <Route
                path="/friends"
                element={
                  <Friends
                    notice={
                      <OldMessagesNotice next={<NotificationsNotice />} />
                    }
                  />
                }
              />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/friends" replace />} />
            </Route>
          </Routes>
        </HashRouter>
      </MotionConfig>
    </Provider>
  );
}
