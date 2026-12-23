import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, TextField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { changePassword, MIN_PASSWORD_LENGTH } from "../messapp/api";
import { AUTH_ERROR_KEYS, classifyAuthError } from "../messapp/errors";
import { deleteMessappAccount, useMessappUserId } from "../messapp/use-messapp";
import "./security.scss";

const errorKey = (err: unknown) => {
  const kind = classifyAuthError(err);
  // The email is not asked for here, so only the password can be wrong.
  return kind === "invalid_credentials"
    ? "wrong_password"
    : AUTH_ERROR_KEYS[kind];
};

function ChangePassword() {
  const { t } = useTranslation("messapp");
  const { showSuccessToast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (next !== repeat) return setError(t("passwords_differ"));
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      setCurrent("");
      setNext("");
      setRepeat("");
      showSuccessToast(t("password_changed"));
    } catch (err) {
      logger.error("Failed to change the password", err);
      setError(t(errorKey(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="chat-security__section" onSubmit={submit}>
      <TextField
        label={t("current_password")}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(event) => setCurrent(event.target.value)}
      />
      <TextField
        label={t("new_password")}
        hint={t("password_hint", { count: MIN_PASSWORD_LENGTH })}
        type="password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        value={next}
        onChange={(event) => setNext(event.target.value)}
      />
      <TextField
        label={t("repeat_password")}
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={(event) => setRepeat(event.target.value)}
      />
      {error && (
        <p className="chat-security__text" role="alert">
          {error}
        </p>
      )}
      <div className="chat-security__actions">
        <Button
          type="submit"
          theme="outline"
          disabled={busy || !current || !next || !repeat}
        >
          {t("change_password")}
        </Button>
      </div>
    </form>
  );
}

function DeleteAccountModal({ onClose }: Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation("messapp");
  const { showSuccessToast } = useToast();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    if (!busy) onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await deleteMessappAccount(password);
      showSuccessToast(t("account_deleted"));
      onClose();
    } catch (err) {
      logger.error("Failed to delete the account", err);
      setError(t(errorKey(err)));
      setBusy(false);
    }
  };

  return (
    <Modal visible title={t("delete_account_title")} onClose={close}>
      <form className="chat-security chat-security__section" onSubmit={submit}>
        <p className="chat-security__text">{t("delete_account_data")}</p>
        <p className="chat-security__text">{t("delete_account_servers")}</p>
        <p className="chat-security__text">{t("delete_account_kept")}</p>
        <TextField
          label={t("current_password")}
          type="password"
          autoComplete="current-password"
          value={password}
          disabled={busy}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && (
          <p className="chat-security__text" role="alert">
            {error}
          </p>
        )}
        <div className="chat-security__actions">
          <Button theme="outline" disabled={busy} onClick={close}>
            {t("cancel")}
          </Button>
          <Button type="submit" theme="danger" disabled={busy || !password}>
            {t(busy ? "deleting_account" : "delete_account_confirm")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Settings > Profile & data: the password of the signed-in account, and its deletion. */
export function AccountSettings() {
  const { t } = useTranslation("messapp");
  const userId = useMessappUserId();
  const [deleting, setDeleting] = useState(false);

  if (!userId) return null;

  return (
    <>
      <section className="settings-context-panel__group chat-security">
        <h3>{t("change_password")}</h3>
        <ChangePassword />
      </section>
      <section className="settings-context-panel__group chat-security">
        <h3>{t("delete_account")}</h3>
        <p className="chat-security__text">{t("delete_account_hint")}</p>
        <div className="chat-security__actions">
          <Button theme="danger" onClick={() => setDeleting(true)}>
            {t("delete_account")}
          </Button>
        </div>
      </section>
      {deleting && <DeleteAccountModal onClose={() => setDeleting(false)} />}
    </>
  );
}
