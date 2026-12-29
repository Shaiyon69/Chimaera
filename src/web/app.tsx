import i18n from "i18next";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initReactI18next } from "react-i18next";

import "@fontsource/figtree/400.css";
import "@fontsource/figtree/600.css";
import "@fontsource/outfit/500.css";
import "react-tooltip/dist/react-tooltip.css";
import { startLayoutClass } from "@renderer/device";
import translation from "../locales/en/translation.json";
import web from "../locales/en/web.json";
import { startAccess } from "./access";
import { Screens } from "./screens";
import "./web.scss";

startLayoutClass();
startAccess();

void i18n.use(initReactI18next).init({
  resources: { en: { ...translation, web } },
  lng: "en",
  interpolation: { escapeValue: false },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Screens />
  </StrictMode>
);
