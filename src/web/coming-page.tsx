import { useTranslation } from "react-i18next";

import icon from "../renderer/src/assets/icons/chimaera.png";
import { Downloads } from "./downloads";

export function ComingPage() {
  const { t } = useTranslation("web");

  return (
    <main className="page">
      <p className="page__brand">
        <img src={icon} alt="" width={48} height={48} />
        Chimaera
      </p>
      <h1>{t("coming_title")}</h1>
      <p>{t("coming_body")}</p>
      <Downloads />
    </main>
  );
}
