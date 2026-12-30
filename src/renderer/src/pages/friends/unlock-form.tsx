import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, TextField } from "@renderer/components";

import { classifyUnlockError } from "./messapp/errors";

const UNLOCK_ERROR_KEYS = {
  wrong_pin: "wrong_pin",
  no_backup: "no_backup",
  key_mismatch: "key_mismatch",
  network: "network_error",
  unknown: "action_failed",
} as const;

/** Asks for the PIN of the old MessApp key backup. */
export function UnlockForm({
  onUnlock,
  inModal = false,
}: Readonly<{ onUnlock: (pin: string) => Promise<void>; inModal?: boolean }>) {
  const { t } = useTranslation("messapp");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);

    try {
      await onUnlock(pin);
    } catch (err) {
      setError(t(UNLOCK_ERROR_KEYS[classifyUnlockError(err)]));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className={`friends__unlock ${inModal ? "friends__unlock--modal" : ""}`}
      onSubmit={submit}
    >
      {!inModal && <h3 className="friends__title">{t("unlock_title")}</h3>}
      <p className="friends__hint">{t("unlock_description")}</p>
      <TextField
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={6}
        label={t("pin")}
        value={pin}
        onChange={(event) => setPin(event.target.value.replaceAll(/\D/g, ""))}
        error={error}
      />
      <Button type="submit" disabled={busy || pin.length !== 6}>
        {busy ? t("unlocking") : t("unlock")}
      </Button>
    </form>
  );
}
