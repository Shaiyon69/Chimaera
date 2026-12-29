import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { Button, TextField } from "@renderer/components";
import { useLibrary, useUserDetails } from "@renderer/hooks";
import chimaeraIcon from "@renderer/assets/icons/chimaera.png";
import { resolveImageSource } from "@renderer/components/game-art/image-source";
import { sendPasswordReset, signIn, signUp } from "./messapp/api";
import { AUTH_ERROR_KEYS, classifyAuthError } from "./messapp/errors";
import { useMessappUserId } from "./messapp/use-messapp";
import "./friends.scss";
import "./sign-in.scss";

type AuthMode = "sign_in" | "sign_up";

function AuthForm() {
  const { t } = useTranslation("messapp");
  const [mode, setMode] = useState<AuthMode>("sign_in");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isSignUp = mode === "sign_up";

  const switchMode = () => {
    setMode(isSignUp ? "sign_in" : "sign_up");
    setError(null);
    setNotice(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      if (isSignUp) {
        const { needsConfirmation } = await signUp(
          email,
          password,
          username.trim()
        );
        if (needsConfirmation) {
          setNotice(t("check_email"));
          setMode("sign_in");
        }
      } else {
        await signIn(email, password);
      }
    } catch (err) {
      // Never surface the raw SDK message; map what we recognize, fall back to one calm string.
      const kind = classifyAuthError(err);
      // "Incorrect email or password" is wrong copy for a failed sign-up.
      setError(
        t(
          isSignUp && kind === "invalid_credentials"
            ? "action_failed"
            : AUTH_ERROR_KEYS[kind]
        )
      );
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    setNotice(null);
    if (!email) return setError(t("reset_needs_email"));
    setBusy(true);
    setError(null);
    try {
      await sendPasswordReset(email);
      setNotice(t("reset_sent"));
    } catch (err) {
      setError(t(AUTH_ERROR_KEYS[classifyAuthError(err)]));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sign-in__form" onSubmit={submit}>
      <img className="sign-in__logo" src={chimaeraIcon} alt="" />
      <h1 className="sign-in__title">
        {t(isSignUp ? "sign_up_title" : "sign_in_title")}
      </h1>
      <p className="sign-in__hint">{t("sign_in_description")}</p>
      {notice && (
        <p className="friends__notice" role="status">
          {notice}
        </p>
      )}
      <TextField
        label={t("email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      {isSignUp && (
        <TextField
          label={t("username")}
          autoComplete="nickname"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
      )}
      <TextField
        label={t("password")}
        type="password"
        autoComplete={isSignUp ? "new-password" : "current-password"}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        error={error}
      />
      {!isSignUp && (
        <button
          type="button"
          className="friends__link sign-in__forgot"
          disabled={busy}
          onClick={() => void resetPassword()}
        >
          {t("forgot_password")}
        </button>
      )}
      <Button
        type="submit"
        className="sign-in__submit"
        disabled={busy || !email || !password || (isSignUp && !username.trim())}
      >
        {busy
          ? t(isSignUp ? "signing_up" : "signing_in")
          : t(isSignUp ? "sign_up" : "sign_in")}
      </Button>
      <p className="sign-in__switch">
        {t(isSignUp ? "have_account" : "no_account")}{" "}
        <button
          type="button"
          className="friends__link"
          disabled={busy}
          onClick={switchMode}
        >
          {t(isSignUp ? "sign_in" : "sign_up")}
        </button>
      </p>
    </form>
  );
}

const MAX_ART = 3;
const ART_MS = 9000;

/** Wide art of the games played last, one picture at a time. */
function SignInBackdrop() {
  const { library } = useLibrary();
  const [broken, setBroken] = useState<string[]>([]);
  const [turn, setTurn] = useState(0);

  // Anyone can see this screen, so games kept private stay out of it.
  const art = library
    .filter(
      (game) => !game.isDeleted && !game.isConcealed && !game.isHiddenFromOthers
    )
    .sort(
      (a, b) =>
        new Date(b.lastTimePlayed ?? 0).getTime() -
        new Date(a.lastTimePlayed ?? 0).getTime()
    )
    .map((game) =>
      [game.customHeroImageUrl, game.libraryHeroImageUrl].find(
        (url) => url && !broken.includes(url)
      )
    )
    .filter((url): url is string => Boolean(url))
    .slice(0, MAX_ART);
  const count = art.length;

  useEffect(() => {
    if (
      count < 2 ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const timer = setInterval(() => setTurn((current) => current + 1), ART_MS);
    return () => clearInterval(timer);
  }, [count]);

  return (
    <div className="sign-in__backdrop" aria-hidden="true">
      {art.map((url, index) => (
        <img
          key={url}
          className={`sign-in__art${index === turn % count ? " sign-in__art--shown" : ""}`}
          src={resolveImageSource(url, Math.ceil(window.screen.height))}
          alt=""
          onError={() => setBroken((current) => [...current, url])}
        />
      ))}
    </div>
  );
}

/** The MESSAPP sign-in, opened from the profile button; leaves for the profile once signed in. */
export default function SignIn() {
  const navigate = useNavigate();
  const userId = useMessappUserId();
  const { userDetails } = useUserDetails();

  useEffect(() => {
    if (userId)
      navigate(userDetails ? `/profile/${userDetails.id}` : "/", {
        replace: true,
      });
  }, [userId, userDetails, navigate]);

  return (
    <div className="sign-in">
      <SignInBackdrop />
      <AuthForm />
    </div>
  );
}
