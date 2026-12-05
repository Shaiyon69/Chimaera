import { useContext, useEffect, useState } from "react";
import { Trans, useTranslation } from "react-i18next";

import { CheckboxField, Link, TextField } from "@renderer/components";
import { settingsContext } from "@renderer/context";
import { useAppSelector } from "@renderer/hooks";
import {
  DEFAULT_DETAILS,
  DEFAULT_STATE,
  PLACEHOLDERS,
} from "@renderer/rich-presence";
import type { UserPreferences } from "@types";
import "./settings-torbox.scss";

const DISCORD_DEVELOPERS_URL = "https://discord.com/developers/applications";

const buildForm = (preferences: UserPreferences | null) => ({
  discordAppId: preferences?.discordAppId ?? "",
  richPresenceDetails: preferences?.richPresenceDetails ?? "",
  richPresenceState: preferences?.richPresenceState ?? "",
});

/** Discord Rich Presence: on/off, own app id, the two line templates and the idle status. */
export function SettingsDiscord() {
  const { t } = useTranslation("settings");
  const { updateUserPreferences } = useContext(settingsContext);
  const preferences = useAppSelector((state) => state.userPreferences.value);
  const enabled = preferences?.discordRichPresence !== false;
  const idle = preferences?.richPresenceIdle !== false;
  const [form, setForm] = useState(() => buildForm(preferences));

  useEffect(() => setForm(buildForm(preferences)), [preferences]);

  // Text saves on blur, so the presence does not restart on every keystroke.
  const field = (name: keyof typeof form) => ({
    value: form[name],
    disabled: !enabled,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm((prev) => ({ ...prev, [name]: event.target.value })),
    onBlur: () => {
      if (form[name] !== (preferences?.[name] ?? ""))
        void updateUserPreferences({ [name]: form[name].trim() || null });
    },
  });

  return (
    <div className="settings-torbox__form">
      <p className="settings-torbox__description">
        {t("rich_presence_description")}
      </p>

      <CheckboxField
        label={t("rich_presence_enabled")}
        checked={enabled}
        onChange={() =>
          void updateUserPreferences({ discordRichPresence: !enabled })
        }
      />

      <CheckboxField
        label={t("rich_presence_idle_toggle")}
        checked={enabled && idle}
        disabled={!enabled}
        onChange={() => void updateUserPreferences({ richPresenceIdle: !idle })}
      />

      <TextField
        label={t("rich_presence_details")}
        placeholder={DEFAULT_DETAILS}
        {...field("richPresenceDetails")}
      />

      <TextField
        label={t("rich_presence_state")}
        placeholder={DEFAULT_STATE}
        hint={t("rich_presence_placeholders", {
          placeholders: PLACEHOLDERS.map((name) => `{${name}}`).join(", "),
        })}
        {...field("richPresenceState")}
      />

      <TextField
        label={t("rich_presence_app_id")}
        placeholder={t("rich_presence_app_id_placeholder")}
        inputMode="numeric"
        hint={
          <Trans i18nKey="rich_presence_app_id_hint" ns="settings">
            <Link to={DISCORD_DEVELOPERS_URL} />
          </Trans>
        }
        {...field("discordAppId")}
      />
    </div>
  );
}
