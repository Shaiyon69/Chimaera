import i18n from "i18next";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";

import "@fontsource/figtree/400.css";
import "@fontsource/figtree/600.css";
import "@fontsource/outfit/500.css";
import web from "../locales/en/web.json";
import { ComingPage } from "./coming-page";
import "./web.scss";

void i18n.use(initReactI18next).init({
  resources: { en: { web } },
  lng: "en",
  defaultNS: "web",
  interpolation: { escapeValue: false },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ComingPage />
  </StrictMode>
);
