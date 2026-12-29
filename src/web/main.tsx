// The pages anyone can open without signing in. They load nothing of the app.
import i18n from "i18next";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";

import "@fontsource/figtree/400.css";
import "@fontsource/figtree/600.css";
import "@fontsource/outfit/500.css";
import web from "../locales/en/web.json";
import { inviteToken } from "../shared/invite-link-core";
import { resetToken } from "../shared/reset-link-core";
import { DownloadPage } from "./download-page";
import { JoinPage } from "./join-page";
import { ResetPage } from "./reset-page";
import "./web.scss";

const page = () => {
  if (/^\/join\/?$/.test(location.pathname))
    return <JoinPage token={inviteToken(location.hash)} />;
  if (/^\/reset\/?$/.test(location.pathname))
    return <ResetPage token={resetToken(location.hash)} />;
  return <DownloadPage />;
};
// A token is kept in memory only, and out of the address bar before anything else runs.
const opened = page();
if (location.hash) history.replaceState(null, "", location.pathname);
// A link pasted into this same tab changes only the hash, which does not load the page again.
window.addEventListener("hashchange", () => location.reload());

void i18n.use(initReactI18next).init({
  resources: {
    en: {
      web,
      // The shared TextField asks for its one string here.
      forms: { toggle_password_visibility: web.toggle_password_visibility },
    },
  },
  lng: "en",
  defaultNS: "web",
  interpolation: { escapeValue: false },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>{opened}</StrictMode>
);
