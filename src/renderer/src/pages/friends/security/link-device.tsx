import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";

import { restoreProblem } from "../messapp/e2ee-start-core";

// Crockford base32 has no U; typed O, I and L are read as 0 and 1 later, in Rust.
const isCompleteCode = (input: string) =>
  /^[0-9A-TV-Z]{32}$/i.test(input.replace(/[\s-]/g, ""));

interface LinkDeviceProps {
  onRecover: (code: string) => Promise<void>;
}

/** A signed-in device that can't read messages yet: unlock it with the recovery code. */
// Approving from another device comes back in milestone 4 (link_approve_* strings kept).
export function LinkDevice({ onRecover }: Readonly<LinkDeviceProps>) {
  const { t } = useTranslation("chat_security");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isCompleteCode(code)) {
      setError(t("code_incomplete"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRecover(code);
    } catch (err) {
      logger.error("Failed to unlock chats with the recovery code", err);
      setError(t(`code_${restoreProblem(err)}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chat-security__page">
      <div className="chat-security__intro">
        <h2>{t("link_title")}</h2>
        <p>{t("link_description")}</p>
      </div>

      <form className="chat-security__section" onSubmit={submit}>
        <h3>{t("link_code_title")}</h3>
        <TextField
          label={t("recovery_code")}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
          value={code}
          aria-invalid={Boolean(error)}
          error={error && <span role="alert">{error}</span>}
          onChange={(event) => {
            setCode(event.target.value);
            setError(null);
          }}
        />
        <div className="chat-security__actions">
          <Button type="submit" disabled={busy || !code.trim()}>
            {t(busy ? "unlocking" : "unlock")}
          </Button>
        </div>
      </form>
    </div>
  );
}
