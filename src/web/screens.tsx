import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components/button/button";
import { AuthForm } from "@renderer/pages/friends/auth-form";
import { restartAccess, signOutHere, useScreen } from "./access";
import { GetChimaera } from "./downloads";
import { Page } from "./page";
import { readServerInvite } from "./server-invite-core";
import { DeadInvite, InviteInApp, InviteQuestion } from "./server-invite-page";
import { Shell } from "./shell";

function SignOutButton() {
  const { t } = useTranslation("web");

  return (
    <Button theme="outline" onClick={() => void signOutHere()}>
      {t("sign_out")}
    </Button>
  );
}

/** The one screen that fits the session, the web access and the connection. */
export function Screens(): ReactNode {
  const { t } = useTranslation("web");
  const screen = useScreen();
  // Kept until the person answers, so it is still there after a sign-in.
  const [invite, setInvite] = useState(() =>
    readServerInvite(location.pathname)
  );
  const leaveInvite = (channelId?: string) => {
    history.replaceState(
      null,
      "",
      channelId ? `/#/friends?open=${encodeURIComponent(channelId)}` : "/"
    );
    setInvite(null);
  };

  if (invite && !invite.code)
    return <DeadInvite text={invite.text} onLeave={() => leaveInvite()} />;
  const code = invite?.code;

  switch (screen) {
    case "starting":
    case "signing_out":
      return (
        <main className="starting">
          <p role="status">{t(screen)}</p>
        </main>
      );
    case "cannot_connect":
      return (
        <Page key={screen} title={t("cannot_connect_title")} focusTitle>
          <p>{t("cannot_connect_body")}</p>
          <Button onClick={restartAccess}>{t("retry")}</Button>
        </Page>
      );
    case "sign_in":
    case "suspended":
      if (code && screen === "sign_in")
        return <InviteInApp key={screen} code={code} signedIn={false} />;
      return (
        <main className="sign-in">
          <AuthForm key={screen} suspended={screen === "suspended"} />
          <p className="sign-in__app">
            <a href="/download">{t("get_app")}</a>
          </p>
        </main>
      );
    case "no_access":
      if (code) return <InviteInApp key={screen} code={code} signedIn />;
      return (
        <Page key={screen} title={t("no_access_title")} focusTitle>
          <p>{t("no_access_body")}</p>
          <GetChimaera />
          <SignOutButton />
        </Page>
      );
    case "open":
      if (code)
        return (
          <InviteQuestion key={screen} code={code} onLeave={leaveInvite} />
        );
      return <Shell key={screen} />;
  }
}
