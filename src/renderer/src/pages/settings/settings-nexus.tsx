import { useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";

import { Button, Link, TextField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import type { NexusAccount } from "@types";
import "./settings-torbox.scss";

const NEXUS_API_KEY_URL = "https://www.nexusmods.com/users/myaccount?tab=api";

/** Personal API key for Nexus Mods, kept in the OS keyring by the Rust side, never in preferences. */
export function SettingsNexus() {
  const { t } = useTranslation("settings");
  const { showSuccessToast, showErrorToast } = useToast();
  const [account, setAccount] = useState<NexusAccount | null>(null);
  const [key, setKey] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [handlesLinks, setHandlesLinks] = useState(false);

  useEffect(() => {
    window.electron
      .getNexusAccount()
      .then(setAccount)
      .catch((error) => logger.error("Nexus account check failed", error))
      .finally(() => setIsLoading(false));
    window.electron
      .getNxmHandler()
      .then(setHandlesLinks)
      .catch((error) => logger.error("nxm handler check failed", error));
  }, []);

  const useForLinks = async () => {
    try {
      setHandlesLinks(await window.electron.setNxmHandler());
    } catch (error) {
      showErrorToast(
        t("nexus_links_failed"),
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  const save: React.FormEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    setIsLoading(true);
    try {
      const linked = await window.electron.setNexusApiKey(key);
      setAccount(linked);
      setKey("");
      showSuccessToast(t("nexus_linked", { name: linked.name }));
    } catch (error) {
      showErrorToast(
        t("nexus_key_failed"),
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      setIsLoading(false);
    }
  };

  const remove = async () => {
    setIsLoading(true);
    try {
      await window.electron.clearNexusApiKey();
      setAccount(null);
    } catch (error) {
      showErrorToast(
        t("nexus_key_failed"),
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form className="settings-torbox__form" onSubmit={save}>
      <p className="settings-torbox__description">{t("nexus_description")}</p>

      {account ? (
        <div className="settings-torbox__description-container">
          <p>
            {t("nexus_signed_in", {
              name: account.name,
              tier: account.isPremium ? t("nexus_premium") : t("nexus_free"),
            })}
          </p>
          <Button theme="outline" onClick={remove} disabled={isLoading}>
            {t("nexus_remove_key")}
          </Button>
        </div>
      ) : (
        <TextField
          label={t("nexus_api_key")}
          value={key}
          type="password"
          onChange={(event) => setKey(event.target.value)}
          placeholder={t("nexus_api_key")}
          rightContent={
            <Button type="submit" disabled={isLoading || !key.trim()}>
              {t("save_changes")}
            </Button>
          }
          hint={
            <Trans i18nKey="nexus_api_key_hint" ns="settings">
              <Link to={NEXUS_API_KEY_URL} />
            </Trans>
          }
        />
      )}

      <div className="settings-torbox__description-container">
        <p>{t(handlesLinks ? "nexus_links_on" : "nexus_links_off")}</p>
        {!handlesLinks && (
          <Button theme="outline" onClick={useForLinks}>
            {t("nexus_links_button")}
          </Button>
        )}
      </div>
    </form>
  );
}
