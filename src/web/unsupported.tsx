import {
  AppWindowIcon,
  ExportIcon,
  PlusSquareIcon,
} from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components/button/button";
import { GetChimaera } from "./downloads";
import { Page } from "./page";
import { SignOutButton } from "./sign-out-button";
import type { Support } from "./support-core";

const STEPS = [
  { icon: ExportIcon, text: "home_share" },
  { icon: PlusSquareIcon, text: "home_add" },
  { icon: AppWindowIcon, text: "home_open" },
];

/** Stands where the chats would be, before anyone types a recovery code. */
export function Unsupported({
  why,
}: Readonly<{ why: Exclude<Support, "ok"> }>) {
  const { t } = useTranslation("web");

  return (
    <Page title={t(`${why}_title`)} focusTitle>
      <p>{t(`${why}_body`)}</p>
      {why === "home_screen" && (
        <>
          <ol className="home-steps">
            {STEPS.map(({ icon: Icon, text }) => (
              <li key={text}>
                <Icon size={28} aria-hidden />
                <span>{t(text)}</span>
              </li>
            ))}
          </ol>
          <p>{t("home_missing")}</p>
        </>
      )}
      {why === "no_storage" && (
        <>
          <Button onClick={() => location.reload()}>{t("retry")}</Button>
          <GetChimaera />
        </>
      )}
      <SignOutButton />
    </Page>
  );
}
