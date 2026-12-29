import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import chimaeraIcon from "@renderer/assets/icons/chimaera.png";
// Not the components index, which would bring the whole launcher into the website.
import { Button } from "@renderer/components/button/button";
import { TextField } from "@renderer/components/text-field/text-field";
import { signIn } from "./messapp/api";
import { AUTH_ERROR_KEYS, classifyAuthError } from "./messapp/errors";
import "./sign-in.scss";

/** The sign-in form of the apps and the website. `suspended` says why the person was signed out. */
export function AuthForm({ suspended }: Readonly<{ suspended: boolean }>) {
  const { t } = useTranslation("messapp");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const passwordInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(
    suspended ? t("account_suspended") : null
  );
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await signIn(email, password);
    } catch (err) {
      // Never surface the raw SDK message; map what we recognize, fall back to one calm string.
      setError(t(AUTH_ERROR_KEYS[classifyAuthError(err)]));
      // The button was disabled meanwhile, which drops the keyboard's place.
      passwordInput.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sign-in__form" onSubmit={submit}>
      <img className="sign-in__logo" src={chimaeraIcon} alt="" />
      <h1 className="sign-in__title">{t("sign_in_title")}</h1>
      <p className="sign-in__hint">{t("sign_in_description")}</p>
      <TextField
        label={t("email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <TextField
        ref={passwordInput}
        label={t("password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={error && <span role="alert">{error}</span>}
        aria-invalid={Boolean(error)}
      />
      <Button
        type="submit"
        className="sign-in__submit"
        disabled={busy || !email || !password}
      >
        {t(busy ? "signing_in" : "sign_in")}
      </Button>
      <p className="sign-in__help">{t("forgot_password")}</p>
    </form>
  );
}
