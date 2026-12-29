import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CheckboxField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { setWebAccess } from "./admin-api";
import type { AccountRow } from "./admin-core";

interface WebAccessSwitchProps {
  account: AccountRow;
  onSaved: (id: string, change: Pick<AccountRow, "webAccess">) => void;
  onFailed: () => Promise<void>;
}

/** Whether one account may use Chimaera web. Saves at once and goes back when the server refuses. */
export function WebAccessSwitch({
  account,
  onSaved,
  onFailed,
}: Readonly<WebAccessSwitchProps>) {
  const { t } = useTranslation("settings");
  const { showErrorToast } = useToast();
  const [saving, setSaving] = useState<boolean | null>(null);

  const save = async (webAccess: boolean) => {
    if (saving !== null) return;
    setSaving(webAccess);
    try {
      onSaved(account.id, {
        webAccess: await setWebAccess(account.id, webAccess),
      });
    } catch (err) {
      logger.error("Failed to change web access", err);
      showErrorToast(t("admin_web_failed", { name: account.name }));
      // A lost answer may hide a saved change, so ask the server again.
      void onFailed();
    }
    setSaving(null);
  };

  return (
    <CheckboxField
      label={t("admin_web")}
      aria-label={t("admin_web_named", { name: account.name })}
      checked={saving ?? account.webAccess}
      // Not "disabled", which would drop the keyboard focus.
      aria-disabled={saving !== null}
      onChange={(event) => void save(event.target.checked)}
    />
  );
}
