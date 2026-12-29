import { CheckIcon, CopyIcon } from "@primer/octicons-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components/button/button";
import { logger } from "@renderer/logger";
import { AuthForm } from "@renderer/pages/friends/auth-form";
import {
  fetchServerList,
  joinServer,
  previewInvite,
} from "@renderer/pages/friends/messapp/servers";
import {
  firstTextChannel,
  serverErrorKey,
  type InvitePreview,
} from "@renderer/pages/friends/messapp/servers-core";
import { currentUserId } from "@renderer/pages/friends/messapp/use-messapp";
import { PersonAvatar } from "@renderer/pages/friends/person-avatar";
import { signOutHere } from "./access";
import { Page } from "./page";
import { inviteStanding } from "./server-invite-core";
import { Wrong } from "./wrong";

const CodeText = ({ children }: Readonly<{ children: string }>) => (
  <code className="invite__code">
    <bdi>{children}</bdi>
  </code>
);

function CodeToCopy({ code }: Readonly<{ code: string }>) {
  const { t } = useTranslation("web");
  const [copied, setCopied] = useState<boolean | null>(null);

  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => setCopied(true),
      (err) => {
        logger.error("Failed to copy an invite code", err);
        setCopied(false);
      }
    );

  return (
    <>
      <div className="invite__copy">
        <CodeText>{code}</CodeText>
        <Button theme="outline" onClick={() => void copy()}>
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          <span aria-live="polite">
            {t(copied ? "invite_copied" : "invite_copy")}
          </span>
        </Button>
      </div>
      {copied === false && (
        <p role="alert">
          <Wrong>{t("invite_copy_failed")}</Wrong>
        </p>
      )}
    </>
  );
}

const focusFirstField = (form: HTMLElement | null) =>
  form?.querySelector("input")?.focus();

/** For a person who cannot join here: the code, and how to use it in the app. */
export function InviteInApp({
  code,
  signedIn,
}: Readonly<{ code: string; signedIn: boolean }>) {
  const { t } = useTranslation("web");
  const [signingIn, setSigningIn] = useState(false);

  if (signingIn) {
    return (
      <main className="sign-in" ref={focusFirstField}>
        <AuthForm suspended={false} />
        <p className="sign-in__app">
          <Button theme="outline" onClick={() => setSigningIn(false)}>
            {t("invite_back")}
          </Button>
        </p>
      </main>
    );
  }

  return (
    <Page title={t("invite_title")} focusTitle>
      <p>{t(signedIn ? "invite_no_access" : "invite_body")}</p>
      <CodeToCopy code={code} />
      <ol className="invite__steps">
        <li>{t("invite_step_open")}</li>
        <li>{t("invite_step_servers")}</li>
        <li>{t("invite_step_paste")}</li>
      </ol>
      <p className="invite__app">
        <a href="/download">{t("get_app")}</a>
      </p>
      <div className="invite__actions">
        {signedIn ? (
          <Button theme="outline" onClick={() => void signOutHere()}>
            {t("sign_out")}
          </Button>
        ) : (
          <Button onClick={() => setSigningIn(true)}>
            {t("invite_sign_in")}
          </Button>
        )}
      </div>
    </Page>
  );
}

/** An invite nobody can join with. `text` is what the address held. */
export function DeadInvite({
  text,
  ended,
  onLeave,
}: Readonly<{ text: string; ended?: boolean; onLeave: () => void }>) {
  const { t } = useTranslation("web");

  return (
    <Page
      title={t(ended ? "invite_ended_title" : "invite_unknown_title")}
      focusTitle
    >
      <p>{t(ended ? "invite_ended_body" : "invite_unknown_body")}</p>
      <CodeText>{text}</CodeText>
      <div className="invite__actions">
        <Button onClick={onLeave}>{t("open_web")}</Button>
      </div>
    </Page>
  );
}

/** Asks before joining. `onLeave` gets the channel to open, if there is one. */
export function InviteQuestion({
  code,
  onLeave,
}: Readonly<{
  code: string;
  onLeave: (channelId?: string) => void;
}>) {
  const { t } = useTranslation("web");
  const { t: tChat } = useTranslation("messapp");
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setPreview(await previewInvite(code));
    } catch (err) {
      logger.error("Failed to read a server invite", err);
      setFailed(true);
    }
  }, [code]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = async (serverId: string) => {
    let channelId: string | undefined;
    try {
      const userId = await currentUserId();
      const list = userId && (await fetchServerList(userId));
      if (list) channelId = firstTextChannel(list.channels, serverId)?.id;
    } catch (err) {
      // The Friends page loads the list again, and says so when it cannot.
      logger.error("Failed to find a channel to open", err);
    }
    onLeave(channelId);
  };

  const answer = async (serverId: () => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await open(await serverId());
    } catch (err) {
      logger.error("Failed to join a server", err);
      const key = serverErrorKey(err);
      setError(key ? tChat(key) : t("invite_join_failed"));
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <Page key="failed" title={t("cannot_connect_title")} focusTitle>
        <p>{t("cannot_connect_body")}</p>
        <div className="invite__actions">
          <Button onClick={() => void load()}>{t("retry")}</Button>
          <Button theme="outline" onClick={() => onLeave()}>
            {t("invite_not_now")}
          </Button>
        </div>
      </Page>
    );
  }

  if (!preview) {
    return (
      <main className="starting">
        <p role="status">{t("invite_loading")}</p>
      </main>
    );
  }

  const { server_id: serverId, server_name: name } = preview;
  const standing = inviteStanding(preview);
  if (!serverId || !name || standing === "unknown" || standing === "ended") {
    return (
      <DeadInvite
        text={code}
        ended={standing === "ended"}
        onLeave={() => onLeave()}
      />
    );
  }

  const member = standing === "member";
  return (
    <Page
      key="question"
      title={t(member ? "invite_member_title" : "invite_question", { name })}
      focusTitle
    >
      <div className="invite__server">
        <PersonAvatar
          large
          profile={{
            id: serverId,
            username: name,
            unique_tag: null,
            public_key: null,
            avatar_url: preview.icon_url,
          }}
        />
        <p>{t("invite_members", { count: preview.member_count ?? 0 })}</p>
      </div>
      {!member && <p>{tChat("servers_not_encrypted")}</p>}
      <div role="alert">{error && <Wrong>{error}</Wrong>}</div>
      <div className="invite__actions">
        {/* aria-disabled keeps the focus here while the answer is on its way. */}
        <Button
          aria-disabled={busy}
          onClick={() =>
            void answer(async () => (member ? serverId : joinServer(code)))
          }
        >
          {member
            ? t("invite_open_server")
            : tChat(busy ? "joining_server" : "join_server")}
        </Button>
        {!member && (
          <Button theme="outline" disabled={busy} onClick={() => onLeave()}>
            {t("invite_not_now")}
          </Button>
        )}
      </div>
    </Page>
  );
}
