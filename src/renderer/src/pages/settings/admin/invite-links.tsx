import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Clock, Link, X } from "lucide-react";

import {
  Button,
  CheckboxField,
  ConfirmationModal,
  TextField,
} from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { cancelInvite, makeInviteLink } from "./admin-api";
import type { AccountRow, Invite } from "./admin-core";

const STATUS_ICONS = {
  unused: Link,
  used: Check,
  expired: Clock,
  cancelled: X,
};

interface InviteLinksProps {
  invites?: Invite[];
  accounts?: AccountRow[];
  failed: boolean;
  reload: () => Promise<void>;
}

/** Makes invite links, shows each new one once, and lists them all. */
export function InviteLinks({
  invites,
  accounts,
  failed,
  reload,
}: Readonly<InviteLinksProps>) {
  const { t, i18n } = useTranslation("settings");
  const { showSuccessToast, showWarningToast, showErrorToast } = useToast();
  const fieldRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [allowWeb, setAllowWeb] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<Invite | null>(null);
  const [busy, setBusy] = useState(false);

  const make = async () => {
    setBusy(true);
    try {
      setLink(await makeInviteLink(note, allowWeb));
      setNote("");
      setAllowWeb(false);
      void reload();
    } catch (err) {
      logger.error("Failed to make an invite link", err);
      showErrorToast(t("admin_invite_make_failed"));
    }
    setBusy(false);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showSuccessToast(t("admin_invite_copied"));
    } catch (err) {
      logger.error("Failed to copy an invite link", err);
      showErrorToast(t("admin_invite_copy_failed"));
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    void (link ? copy(link) : make());
  };

  const cancel = async () => {
    if (!cancelling || busy) return;
    setBusy(true);
    try {
      if (await cancelInvite(cancelling.id))
        showSuccessToast(t("admin_invite_cancel_done"));
      // Its own duration also restarts the timer of a toast that is still showing.
      else showWarningToast(t("admin_invite_just_used"), undefined, 8000);
      await reload();
    } catch (err) {
      logger.error("Failed to cancel an invite link", err);
      showErrorToast(t("admin_invite_cancel_failed"));
    }
    setCancelling(null);
    setBusy(false);
  };

  const noteOf = (invite: Invite | null) =>
    invite?.note ?? t("admin_invite_no_note");

  const detail = ({ status, expiresAt, accountId }: Invite) => {
    if (status === "unused")
      return t("admin_invite_expires", {
        date: new Date(expiresAt).toLocaleDateString(i18n.language, {
          month: "short",
          day: "numeric",
        }),
      });
    if (status !== "used") return null;
    const account = accounts?.find(({ id }) => id === accountId);
    return account
      ? t("admin_invite_made", { name: account.name })
      : t("admin_invite_no_account");
  };

  const list = (shown: Invite[]) => (
    <ul className="settings-admin__list">
      {shown.map((invite) => {
        const Icon = STATUS_ICONS[invite.status];
        const about = detail(invite);
        return (
          <li key={invite.id} className="settings-admin__invite">
            <div className="settings-admin__person">
              <div className="settings-admin__name">{noteOf(invite)}</div>
              <div className="settings-admin__state">
                <span>
                  <Icon size={14} aria-hidden />
                  {t(`admin_invite_${invite.status}`)}
                </span>
                {about && <span>{about}</span>}
                {invite.allowWeb && (
                  <span>{t("admin_invite_web_allowed")}</span>
                )}
              </div>
            </div>
            {invite.status === "unused" && (
              <Button
                theme="dark"
                className="settings-admin__quiet"
                aria-label={t("admin_invite_cancel_named", {
                  note: noteOf(invite),
                })}
                onClick={() => setCancelling(invite)}
              >
                {t("admin_invite_cancel")}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );

  const unused = invites?.filter(({ status }) => status === "unused");
  const past = invites?.filter(({ status }) => status !== "unused");

  return (
    <section className="settings-context-panel__group settings-admin">
      <h3>{t("admin_invites")}</h3>
      {/* One field and button for both steps, so the keyboard focus stays in place. */}
      <form className="settings-admin__form" onSubmit={submit}>
        <TextField
          ref={fieldRef}
          label={t(link ? "admin_invite_new" : "admin_invite_note")}
          placeholder={t("admin_invite_note_placeholder")}
          value={link ?? note}
          readOnly={link !== null || busy}
          maxLength={link ? undefined : 80}
          onChange={(event) => setNote(event.target.value)}
          onFocus={(event) => link && event.target.select()}
        />
        {!link && (
          <CheckboxField
            label={t("admin_invite_allow_web")}
            checked={allowWeb}
            aria-disabled={busy}
            onChange={(event) => !busy && setAllowWeb(event.target.checked)}
          />
        )}
        <Button type="submit" aria-disabled={busy}>
          {t(link ? "admin_invite_copy" : "admin_invite_make")}
        </Button>
      </form>
      <div role="status">
        {link && (
          <div className="settings-admin__facts">
            <p>{t("admin_invite_facts")}</p>
            <Button
              theme="dark"
              className="settings-admin__quiet"
              onClick={() => {
                setLink(null);
                fieldRef.current?.focus();
              }}
            >
              {t("admin_invite_done")}
            </Button>
          </div>
        )}
      </div>
      {failed && (
        <div className="settings-admin__failed" role="alert">
          <p>{t("admin_invites_failed")}</p>
          <Button theme="outline" onClick={() => void reload()}>
            {t("admin_retry")}
          </Button>
        </div>
      )}
      {!invites && !failed && (
        <SkeletonRows label={t("admin_invites_loading")} count={2} />
      )}
      {unused?.length === 0 && <p>{t("admin_invites_empty")}</p>}
      {unused && unused.length > 0 && list(unused)}
      {past && past.length > 0 && (
        <details className="settings-admin__past">
          <summary>{t("admin_invites_past", { count: past.length })}</summary>
          {list(past)}
        </details>
      )}
      <ConfirmationModal
        visible={cancelling !== null}
        title={t("admin_invite_cancel_named", { note: noteOf(cancelling) })}
        descriptionText={t("admin_invite_cancel_confirm")}
        onClose={() => setCancelling(null)}
        onConfirm={() => void cancel()}
        cancelButtonLabel={t("admin_invite_keep")}
        confirmButtonLabel={t("admin_invite_cancel")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={busy}
      />
    </section>
  );
}
