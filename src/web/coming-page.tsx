import { useTranslation } from "react-i18next";

import { Downloads } from "./downloads";
import { Page } from "./page";

export function ComingPage() {
  const { t } = useTranslation("web");

  return (
    <Page title={t("coming_title")}>
      <p>{t("coming_body")}</p>
      <Downloads />
    </Page>
  );
}
