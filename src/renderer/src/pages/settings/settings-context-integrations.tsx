import { isMobile } from "@renderer/helpers";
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
      <div className="settings-context-panel__group">
        <SettingsSteam />
        <SettingsGog />
        <SettingsEpic />
      </div>

      {/* Discord presence, mods and debrid downloads are PC-only. */}
      {!isMobile && (
        <>
          <hr className="settings-context-panel__divider" />

          <div className="settings-context-panel__group">
            <h3>{t("discord_rich_presence")}</h3>
            <SettingsDiscord />
          </div>

          <hr className="settings-context-panel__divider" />

          <div className="settings-context-panel__group">
            <h3>{t("nexus_mods")}</h3>
            <SettingsNexus />
          </div>

          <hr className="settings-context-panel__divider" />

          <div className="settings-context-panel__group">
            <h3>{t("debrid_services")}</h3>
            <SettingsDebrid />
          </div>
        </>
      )}
    </div>
  );
}
