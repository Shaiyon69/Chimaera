import { WarningCircleIcon } from "@phosphor-icons/react";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import "../renderer/src/components/button/button.scss";
import { TextField } from "../renderer/src/components/text-field/text-field";
import { Downloads, SupportedDevices } from "./downloads";
import {
  accountProblems,
  deviceFrom,
  joinAnswer,
  type JoinAnswer,
  type Problems,
} from "./join-core";
import { Page } from "./page";

// MESSAPP_URL in the app's messapp/client.ts, which would bring in the Supabase library. The
// function lets anyone redeem a link, so the call needs no key.
const ACCOUNTS =
  "https://boxhdygkyopixoejztuk.supabase.co/functions/v1/accounts";

const redeem = (account: object) =>
  fetch(ACCOUNTS, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "redeem", ...account }),
    signal: AbortSignal.timeout(30_000),
  })
    .then(async (response) => ({
      status: response.status,
      body: (await response.json().catch(() => null)) as unknown,
    }))
    .catch(() => ({ status: 0, body: null }));

// The icon keeps an error apart from a hint without relying on red.
const Wrong = ({ children }: Readonly<{ children: ReactNode }>) => (
  <span className="join__error">
    <WarningCircleIcon size={18} aria-hidden />
    <span>{children}</span>
  </span>
);

function GetChimaera() {
  const device = deviceFrom(navigator.userAgent);
  return device === "apple" ? (
    <SupportedDevices />
  ) : (
    <Downloads device={device} />
  );
}

/** `token` is null when the link has none that can be read. */
export function JoinPage({ token }: Readonly<{ token: string | null }>) {
  const { t } = useTranslation("web");
  const form = useRef<HTMLFormElement>(null);
  const [answer, setAnswer] = useState<JoinAnswer | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [unclear, setUnclear] = useState(false);
  const [sending, setSending] = useState(false);
  const [email, setEmail] = useState("");

  useEffect(() => {
    form.current
      ?.querySelector<HTMLInputElement>("[aria-invalid=true]")
      ?.focus();
  }, [problems]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;

    const data = new FormData(event.currentTarget);
    const read = (name: string) => String(data.get(name) ?? "");
    const account = {
      username: read("username"),
      email: read("email"),
      password: read("password"),
    };
    const found = accountProblems(account);
    setProblems(found);
    setAnswer(null);
    if (Object.keys(found).length) return;

    setSending(true);
    setEmail(account.email.trim());
    const { status, body } = await redeem({ token, ...account });
    const next = joinAnswer(status, body, unclear);
    setSending(false);
    setAnswer(next);
    if (next.kind === "refused") setProblems(next.problems);
    if (next.kind === "unclear") setUnclear(true);
  };

  if (!token || answer?.kind === "dead") {
    return (
      <Page title={t("dead_title")} focusTitle={Boolean(token)}>
        <p>{t(token ? "dead_body" : "unreadable_body")}</p>
        <p>
          {t("dead_have_account")} <a href="/">{t("dead_downloads")}</a>
        </p>
      </Page>
    );
  }

  if (answer?.kind === "made") {
    return (
      <Page title={t("made_title")} focusTitle>
        <p>{t("made_body", { email })}</p>
        {answer.webAllowed && <p>{t("made_web")}</p>}
        <GetChimaera />
      </Page>
    );
  }

  if (answer?.kind === "maybe_made") {
    return (
      <Page title={t("maybe_title")} focusTitle>
        <p>{t("maybe_body")}</p>
        <GetChimaera />
      </Page>
    );
  }

  const field = (name: keyof Problems) => ({
    name,
    required: true,
    error: problems[name] && <Wrong>{t(problems[name])}</Wrong>,
    "aria-invalid": Boolean(problems[name]),
  });

  return (
    <Page title={t("join_title")}>
      <p>{t("join_body")}</p>
      {/* noValidate: the browser's own messages show one field at a time and skip our words. */}
      <form className="join" ref={form} noValidate onSubmit={submit}>
        <TextField
          {...field("username")}
          label={t("name")}
          hint={t("name_hint")}
          autoComplete="nickname"
        />
        <TextField
          {...field("email")}
          type="email"
          label={t("email")}
          hint={t("email_hint")}
          autoComplete="email"
        />
        <TextField
          {...field("password")}
          type="password"
          label={t("password")}
          hint={t("password_hint")}
          autoComplete="new-password"
        />
        <div role="alert">
          {answer?.kind === "unclear" && <Wrong>{t("join_unclear")}</Wrong>}
        </div>
        {/* aria-disabled keeps the focus here while the answer is on its way. */}
        <button
          type="submit"
          className="button button--primary"
          aria-disabled={sending}
        >
          {t(sending ? "join_sending" : "join_submit")}
        </button>
      </form>
    </Page>
  );
}
