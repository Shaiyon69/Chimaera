import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Avatar, Badge, Button } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { logger } from "@renderer/logger";

import { fetchAccounts } from "./admin-api";
import type { AccountRow } from "./admin-core";
import "./settings-admin.scss";

/** Settings > Admin: who has an account. Shown only to the admin, on the PC app. */
export function SettingsAdmin() {
  const { t, i18n } = useTranslation("settings");
  const [accounts, setAccounts] = useState<AccountRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setAccounts(await fetchAccounts());
    } catch (err) {
      logger.error("Failed to load the accounts", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const lastSignIn = (date: string | null) =>
    date
      ? t("admin_last_sign_in", {
          date: new Date(date).toLocaleDateString(i18n.language, {
            dateStyle: "medium",
          }),
        })
      : t("admin_never_signed_in");

  return (
    <div className="settings-context-panel settings-context-panel--single">
      <section className="settings-context-panel__group settings-admin">
        <h3>{t("admin_accounts")}</h3>
        {failed && (
          <div className="settings-admin__failed" role="alert">
            <p>{t("admin_accounts_failed")}</p>
            <Button theme="outline" onClick={() => void load()}>
              {t("admin_retry")}
            </Button>
          </div>
        )}
        {!accounts && !failed && (
          <SkeletonRows
            label={t("admin_accounts_loading")}
            count={4}
            iconRadius="50%"
          />
        )}
        {accounts?.length === 0 && <p>{t("admin_accounts_empty")}</p>}
        {accounts && accounts.length > 0 && (
          <ul className="settings-admin__list">
            {accounts.map((account) => (
              <li key={account.id} className="settings-admin__row">
                <Avatar size={40} src={account.avatarUrl} alt="" />
                <div className="settings-admin__person">
                  <div className="settings-admin__title">
                    <span className="settings-admin__name">{account.name}</span>
                    {account.isYou && <Badge>{t("admin_you")}</Badge>}
                  </div>
                  <span className="settings-admin__email">{account.email}</span>
                </div>
                <span className="settings-admin__seen">
                  {lastSignIn(account.lastSignIn)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
