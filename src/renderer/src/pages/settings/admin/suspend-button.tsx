import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, ConfirmationModal } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { setSuspended } from "./admin-api";
import type { AccountRow } from "./admin-core";

interface SuspendButtonProps {
  account: AccountRow;
  onSaved: (id: string, change: Pick<AccountRow, "suspended">) => void;
  onFailed: () => Promise<void>;
}

/** Suspends one account after a confirmation, or lifts its suspension at once. */
export function SuspendButton({
  account,
  onSaved,
  onFailed,
}: Readonly<SuspendButtonProps>) {
  const { t } = useTranslation("settings");
  const { showErrorToast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const { name, suspended } = account;

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      onSaved(account.id, {
        suspended: await setSuspended(account.id, !suspended),
      });
    } catch (err) {
      logger.error("Failed to change a suspension", err);
      showErrorToast(
        t(suspended ? "admin_suspend_lift_failed" : "admin_suspend_failed", {
          name,
        })
      );
      // A lost answer may hide a saved change, so ask the server again.
      void onFailed();
    }
    setConfirming(false);
    setSaving(false);
  };

  return (
    <>
      <Button
        theme="dark"
        className="settings-admin__quiet"
        aria-label={t(
          suspended ? "admin_suspend_lift_named" : "admin_suspend_named",
          { name }
        )}
        // Not "disabled", which would drop the keyboard focus.
        aria-disabled={saving}
        onClick={() => (suspended ? void save() : setConfirming(true))}
      >
        {t(suspended ? "admin_suspend_lift" : "admin_suspend")}
      </Button>
      <ConfirmationModal
        visible={confirming}
        title={t("admin_suspend_named", { name })}
        descriptionText={t("admin_suspend_confirm", { name })}
        onClose={() => !saving && setConfirming(false)}
        onConfirm={() => void save()}
        cancelButtonLabel={t("admin_suspend_cancel")}
        confirmButtonLabel={t("admin_suspend")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={saving}
      />
    </>
  );
}
