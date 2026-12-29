import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";

import { Avatar, Badge, Button } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { logger } from "@renderer/logger";

import { fetchAccountsAndInvites } from "./admin-api";
import type { AccountRow } from "./admin-core";
import { InviteLinks } from "./invite-links";
import { ResetPasswordButton } from "./reset-password-button";
import { SuspendButton } from "./suspend-button";
import { WebAccessSwitch } from "./web-access-switch";
import "./settings-admin.scss";

/** Settings > Admin: invite links and who has an account. Shown only to the admin, on the PC app. */
export function SettingsAdmin() {
  const { t, i18n } = useTranslation("settings");
  const [data, setData] = useState<Awaited<
    ReturnType<typeof fetchAccountsAndInvites>
  > | null>(null);
  const accounts = data?.accounts;
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setData(await fetchAccountsAndInvites());
    } catch (err) {
      logger.error("Failed to load the accounts and invites", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saved = (id: string, change: Partial<AccountRow>) =>
    setData(
      (current) =>
        current && {
          ...current,
          accounts: current.accounts.map((account) =>
            account.id === id ? { ...account, ...change } : account
          ),
        }
    );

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
      <InviteLinks
        invites={data?.invites}
        accounts={accounts}
        failed={failed}
        reload={load}
      />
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
          <ul className="settings-admin__list settings-admin__accounts">
            {accounts.map((account) => (
              <li key={account.id} className="settings-admin__row">
                <Avatar size={40} src={account.avatarUrl} alt="" />
                <div className="settings-admin__person">
                  <div className="settings-admin__title">
                    <span className="settings-admin__name">{account.name}</span>
                    {account.isYou && <Badge>{t("admin_you")}</Badge>}
                    {account.suspended && (
                      <Badge>
                        <Ban size={12} aria-hidden />
                        {t("admin_suspended")}
                      </Badge>
                    )}
                  </div>
                  <span className="settings-admin__email">{account.email}</span>
                </div>
                <span className="settings-admin__seen">
                  {lastSignIn(account.lastSignIn)}
                </span>
                <div className="settings-admin__controls">
                  <WebAccessSwitch
                    account={account}
                    onSaved={saved}
                    onFailed={load}
                  />
                  <ResetPasswordButton account={account} />
                  {!account.isYou && (
                    <SuspendButton
                      account={account}
                      onSaved={saved}
                      onFailed={load}
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
