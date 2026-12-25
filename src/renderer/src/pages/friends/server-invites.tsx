import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CopyIcon, XIcon } from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { fetchInvites, revokeInvite } from "./messapp/servers";
import { serverErrorKey, type ChatServer } from "./messapp/servers-core";

type Invites = Awaited<ReturnType<typeof fetchInvites>>;

/** The codes people can still join with. For owners and admins. */
export function ServerInvites({ server }: Readonly<{ server: ChatServer }>) {
  const { t } = useTranslation("messapp");
  const { showSuccessToast, showErrorToast } = useToast();
  const [invites, setInvites] = useState<Invites | null>(null);
  const [failed, setFailed] = useState(false);
  const [ending, setEnding] = useState<Invites[number] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setInvites(await fetchInvites(server.id));
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load invites", err);
      setFailed(true);
    }
  }, [server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      showSuccessToast(
        t("invite_copied"),
        t("invite_copied_hint", { name: server.name })
      );
    } catch (err) {
      logger.error("Failed to copy an invite", err);
      showErrorToast(t("invite_copy_failed"));
    }
  };

  const end = async () => {
    if (!ending || busy) return;
    setBusy(true);
    try {
      await revokeInvite(ending.id);
    } catch (err) {
      logger.error("Failed to end an invite", err);
      showErrorToast(t(serverErrorKey(err) ?? "action_failed"));
    }
    setEnding(null);
    await load();
    setBusy(false);
  };

  const limits = ({ uses_left, expires_at }: Invites[number]) =>
    [
      uses_left === null
        ? t("invite_no_limit")
        : t("invite_uses", { count: uses_left }),
      expires_at &&
        t("invite_until", {
          date: new Date(expires_at).toLocaleDateString([], {
            dateStyle: "medium",
          }),
        }),
    ]
      .filter(Boolean)
      .join(", ");

  return (
    <>
      {failed && (
        <div className="friends__retry" role="alert">
          <p className="friends__error">{t("invites_failed")}</p>
          <Button theme="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {!invites && !failed && (
        <SkeletonRows label={t("loading_invites")} count={2} />
      )}
      {invites?.length === 0 && (
        <p className="friends__empty">{t("no_invites")}</p>
      )}
      {invites && invites.length > 0 && (
        <ul className="friends__group">
          {invites.map((invite) => (
            <li key={invite.id} className="friends__row friends__member">
              <span className="friends__person">
                <span className="friends__name">{invite.code}</span>
                <span className="friends__status">{limits(invite)}</span>
              </span>
              <button
                type="button"
                className="friends__menu"
                aria-label={t("copy_invite_named", { code: invite.code })}
                title={t("copy")}
                onClick={() => void copy(invite.code)}
              >
                <CopyIcon size={16} />
              </button>
              <button
                type="button"
                className="friends__menu"
                aria-label={t("end_invite_named", { code: invite.code })}
                title={t("end_invite")}
                onClick={() => setEnding(invite)}
              >
                <XIcon size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmationModal
        visible={ending !== null}
        title={t("end_invite")}
        descriptionText={t("end_invite_confirm", { code: ending?.code })}
        onClose={() => setEnding(null)}
        onConfirm={() => void end()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("end_invite")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={busy}
      />
    </>
  );
}
