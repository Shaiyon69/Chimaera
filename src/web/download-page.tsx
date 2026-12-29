import { useTranslation } from "react-i18next";

import { GetChimaera } from "./downloads";
import { Page } from "./page";

export function DownloadPage() {
  const { t } = useTranslation("web");

  return (
    <Page title={t("download_title")}>
      <p>{t("download_body")}</p>
      <GetChimaera />
      <p>
        <a href="/">{t("open_web")}</a>
      </p>
    </Page>
  );
}
