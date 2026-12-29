import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import "../renderer/src/components/button/button.scss";
import { TextField } from "../renderer/src/components/text-field/text-field";
import { askAccounts } from "./accounts";
import { passwordProblem } from "./join-core";
import { Page } from "./page";
import { resetAnswer, type ResetAnswer } from "./reset-core";
import { Wrong } from "./wrong";

/** `token` is null when the link has none that can be read. */
export function ResetPage({ token }: Readonly<{ token: string | null }>) {
  const { t } = useTranslation("web");
  const input = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState<ResetAnswer | null>(null);
  const [unclear, setUnclear] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (answer?.kind === "refused") input.current?.focus();
  }, [answer]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;

    const password = input.current?.value ?? "";
    const problem = passwordProblem(password);
    setAnswer(problem ? { kind: "refused", problem } : null);
    if (problem) return;

    setSending(true);
    const { status, body } = await askAccounts({
      action: "redeem_reset",
      token,
      password,
    });
    const next = resetAnswer(status, body, unclear);
    setSending(false);
    setAnswer(next);
    if (next.kind === "unclear") setUnclear(true);
  };

  if (!token || answer?.kind === "dead") {
    return (
      <Page title={t("reset_dead_title")} focusTitle={Boolean(token)}>
        <p>{t(token ? "reset_dead_body" : "unreadable_body")}</p>
      </Page>
    );
  }

  if (answer?.kind === "changed") {
    return (
      <Page title={t("reset_changed_title")} focusTitle>
        <p>{t("reset_changed_body")}</p>
        <p>{t("reset_changed_recovery")}</p>
      </Page>
    );
  }

  if (answer?.kind === "maybe_changed") {
    return (
      <Page title={t("reset_maybe_title")} focusTitle>
        <p>{t("reset_maybe_body")}</p>
        <p>{t("reset_changed_recovery")}</p>
      </Page>
    );
  }

  const problem = answer?.kind === "refused" && answer.problem;

  return (
    <Page title={t("reset_title")}>
      <p>{t("reset_body")}</p>
      {/* noValidate: the browser's own messages skip our words. */}
      <form className="link-form" noValidate onSubmit={submit}>
        <TextField
          ref={input}
          type="password"
          name="password"
          required
          label={t("reset_password")}
          hint={t("password_hint")}
          error={problem && <Wrong>{t(problem)}</Wrong>}
          aria-invalid={Boolean(problem)}
          autoComplete="new-password"
        />
        <div role="alert">
          {answer?.kind === "unclear" && <Wrong>{t("reset_unclear")}</Wrong>}
        </div>
        {/* aria-disabled keeps the focus here while the answer is on its way. */}
        <button
          type="submit"
          className="button button--primary"
          aria-disabled={sending}
        >
          {t(sending ? "reset_sending" : "reset_submit")}
        </button>
      </form>
    </Page>
  );
}
