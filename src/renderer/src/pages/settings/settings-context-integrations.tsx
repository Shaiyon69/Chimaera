import { isAndroidApp } from "@renderer/device";
import { useTranslation } from "react-i18next";
import { SettingsDebrid } from "./settings-debrid";
import { SettingsDiscord } from "./settings-discord";
import { SettingsEpic } from "./settings-epic";
import { SettingsGog } from "./settings-gog";
import { SettingsNexus } from "./settings-nexus";
import { SettingsSteam } from "./settings-steam";

export function SettingsContextIntegrations() {
  const { t } = useTranslation("settings");

  return (
    <div className="settings-context-panel">
      <SettingsSteam />
      <SettingsGog />
      <SettingsEpic />

      {/* Discord presence, mods and debrid downloads are PC-only. */}
      {!isAndroidApp && (
        <>
          <div className="settings-context-panel__group">
            <h3>{t("discord_rich_presence")}</h3>
            <SettingsDiscord />
          </div>

          <div className="settings-context-panel__group">
            <h3>{t("nexus_mods")}</h3>
            <SettingsNexus />
          </div>

          <div className="settings-context-panel__group">
            <h3>{t("debrid_services")}</h3>
            <SettingsDebrid />
          </div>
        </>
      )}
    </div>
  );
}
