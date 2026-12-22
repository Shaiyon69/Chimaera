import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  Bug,
  ChevronRight,
  ExternalLink,
  Globe,
  LogOut,
  Sparkles,
} from "lucide-react";

import { Avatar, ConfirmationModal } from "@renderer/components";
import { RELEASE_NOTES_URL } from "@renderer/components/whats-new-modal/whats-new-modal";
import { useToast, useUserDetails } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import {
  logoutMessapp,
  useMessappUserId,
} from "@renderer/pages/friends/messapp/use-messapp";

const WEBSITE_URL = "https://shaiyon69.github.io/Skibidevs/";
const ISSUES_URL = "https://github.com/Shaiyon69/Skibidevs/issues";

// Each section's icon has its own colour (palette blues, gold, teal, slate, soft pink, error
// red; no green, orange or purple), so the list scans by colour as well as by name.
export const tile = (
  Icon: (props: { size?: number; strokeWidth?: number }) => ReactNode,
  tint: string
) => (
  <span
    className="settings__sidebar-glyph"
    style={{ "--tint": tint } as CSSProperties}
  >
    <Icon size={17} strokeWidth={2} />
  </span>
);

/** Phone: who is signed in, above the sections. Opens the profile, or sign-in. */
export function SettingsMobileProfile() {
  const { t } = useTranslation(["sidebar", "user_profile"]);
  const navigate = useNavigate();
  const { userDetails: localDetails } = useUserDetails();
  // As in SidebarProfile: signed out, the local profile stays hidden.
  const userDetails = useMessappUserId() ? localDetails : null;

  return (
    <button
      type="button"
      className="settings__profile"
      onClick={() =>
        navigate(userDetails ? `/profile/${userDetails.id}` : "/sign-in")
      }
    >
      <Avatar size={52} src={userDetails?.profileImageUrl} alt="" />
      <span className="settings__profile-text">
        <span className="settings__profile-name">
          {userDetails ? userDetails.displayName : t("sign_in")}
        </span>
        {userDetails && (
          <span className="settings__profile-hint">
            {t("user_profile:see_profile")}
          </span>
        )}
      </span>
      <ChevronRight
        className="settings__sidebar-chevron"
        size={18}
        aria-hidden
      />
    </button>
  );
}

/** Phone: help links, sign out and the version, below the sections. */
export function SettingsMobileFooter() {
  const { t } = useTranslation(["settings", "user_profile", "whats_new"]);
  const { showErrorToast } = useToast();
  const userId = useMessappUserId();
  const [version, setVersion] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    void window.electron.getVersion().then(setVersion);
  }, []);

  const signOut = async () => {
    setSigningOut(true);
    try {
      await logoutMessapp(userId);
      setConfirming(false);
    } catch (err) {
      logger.error("Failed to sign out", err);
      showErrorToast(t("user_profile:try_again"));
    } finally {
      setSigningOut(false);
    }
  };

  const links = [
    {
      url: RELEASE_NOTES_URL,
      label: t("whats_new:whats_new"),
      icon: tile(Sparkles, "#e8c77d"),
    },
    {
      url: ISSUES_URL,
      label: t("report_problem"),
      icon: tile(Bug, "#f2a7c3"),
    },
    {
      url: WEBSITE_URL,
      label: t("website"),
      icon: tile(Globe, "#4fd1b0"),
    },
  ];

  const group = (label: string) => (
    <div className="settings__sidebar-group">
      <span className="settings__sidebar-group-label">{label}</span>
    </div>
  );

  return (
    <>
      {group(t("support_group"))}
      {links.map(({ url, label, icon }) => (
        <button
          key={url}
          type="button"
          className="settings__sidebar-button"
          onClick={() => window.electron.openExternal(url)}
        >
          <span className="settings__sidebar-button-icon">{icon}</span>
          <span className="settings__sidebar-button-label">{label}</span>
          <ExternalLink
            className="settings__sidebar-chevron"
            size={16}
            aria-hidden
          />
        </button>
      ))}

      {userId && (
        <>
          {group(t("account_group"))}
          <button
            type="button"
            className="settings__sidebar-button"
            onClick={() => setConfirming(true)}
          >
            <span className="settings__sidebar-button-icon">
              {tile(LogOut, "#e5676f")}
            </span>
            <span className="settings__sidebar-button-label">
              {t("user_profile:sign_out")}
            </span>
          </button>
        </>
      )}

      {version && <p className="settings__version">Chimaera v{version}</p>}

      <ConfirmationModal
        visible={confirming}
        title={t("sign_out_title")}
        descriptionText={t("sign_out_description")}
        confirmButtonLabel={t("user_profile:sign_out")}
        cancelButtonLabel={t("user_profile:cancel")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={signingOut}
        onConfirm={() => void signOut()}
        onClose={() => setConfirming(false)}
      />
    </>
  );
}
