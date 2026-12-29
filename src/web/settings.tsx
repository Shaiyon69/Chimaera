import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  PersonIcon,
  ShieldLockIcon,
  SignOutIcon,
} from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { useMobileLayout } from "@renderer/device";
import { BlockedPeople } from "@renderer/pages/friends/security/blocked-people";
import {
  MessageSoundsSetting,
  ReachSetting,
  ReadReceiptsSetting,
} from "@renderer/pages/friends/security/chat-privacy";
import "@renderer/pages/settings/settings.scss";
import { signOutHere } from "./access";

declare const __BUILD_DATE__: string;

function Account() {
  const { t, i18n } = useTranslation("web");
  const [asking, setAsking] = useState(false);
  const built = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(__BUILD_DATE__));

  return (
    <section className="settings-context-panel__group shell__account">
      <Button theme="outline" onClick={() => setAsking(true)}>
        <SignOutIcon size={16} />
        {t("sign_out")}
      </Button>
      <p>{t("built", { date: built })}</p>
      <ConfirmationModal
        visible={asking}
        title={t("sign_out_title")}
        descriptionText={t("sign_out_body")}
        onClose={() => setAsking(false)}
        onConfirm={() => void signOutHere()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("sign_out")}
      />
    </section>
  );
}

interface Section {
  /** In the address: /settings?section=<id>. */
  id: string;
  /** In web.json. */
  label: string;
  icon: ReactNode;
  tint: string;
  content: ReactNode;
}

const SECTIONS: Section[] = [
  {
    id: "privacy",
    label: "settings_privacy",
    icon: <ShieldLockIcon size={18} />,
    tint: "#adc6ff",
    content: (
      <>
        <ReachSetting />
        <ReadReceiptsSetting />
        <MessageSoundsSetting />
        <BlockedPeople />
      </>
    ),
  },
  {
    id: "account",
    label: "settings_account",
    icon: <PersonIcon size={18} />,
    tint: "#9fb3cf",
    content: <Account />,
  },
];

/** The settings of the website. The app's own page is all about the PC. */
export function Settings() {
  const { t } = useTranslation("web");
  const { t: tSettings } = useTranslation("settings");
  const mobileLayout = useMobileLayout();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const picked = SECTIONS.find(({ id }) => id === searchParams.get("section"));
  const section = picked ?? SECTIONS[0];
  const view = picked ? "section" : "list";

  return (
    <section className="settings__container">
      <div
        className={`settings__content ${mobileLayout ? `settings__content--${view}` : ""}`}
      >
        <nav className="settings__sidebar" aria-label={tSettings("settings")}>
          {SECTIONS.map(({ id, label, icon, tint }) => {
            const current = !mobileLayout && id === section.id;
            return (
              <button
                key={id}
                type="button"
                className={`settings__sidebar-button ${current ? "settings__sidebar-button--active" : ""}`}
                aria-current={current ? "page" : undefined}
                // From one section to another, Back still leads out of the settings.
                onClick={() =>
                  setSearchParams(
                    { section: id },
                    {
                      replace: Boolean(picked) || !mobileLayout,
                      state: picked
                        ? location.state
                        : { afterList: mobileLayout },
                    }
                  )
                }
              >
                <span className="settings__sidebar-button-icon">
                  <span
                    className="settings__sidebar-glyph"
                    style={{ "--tint": tint } as React.CSSProperties}
                  >
                    {icon}
                  </span>
                </span>
                <span className="settings__sidebar-button-label">
                  {t(label)}
                </span>
                {mobileLayout && (
                  <ChevronRightIcon
                    className="settings__sidebar-chevron"
                    size={18}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div key={section.id} className="settings__panel">
          {mobileLayout ? (
            <div className="settings__panel-header">
              <button
                type="button"
                className="settings__back"
                aria-label={tSettings("back_to_settings")}
                onClick={() =>
                  // Opened by its address or in the wide view, a section has no list before it.
                  location.state?.afterList
                    ? navigate(-1)
                    : navigate("/settings", { replace: true })
                }
              >
                <ArrowLeftIcon size={20} />
              </button>
              <h2>{t(section.label)}</h2>
            </div>
          ) : (
            <h2>{t(section.label)}</h2>
          )}
          <div className="settings-context-panel">{section.content}</div>
        </div>
      </div>
    </section>
  );
}
