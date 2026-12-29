import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, TextField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import { makeResetLink } from "./admin-api";
import type { AccountRow } from "./admin-core";
import { useCopyLink } from "./use-copy-link";

/** Opens the window that makes a password reset link for one account. */
export function ResetPasswordButton({
  account,
}: Readonly<{ account: AccountRow }>) {
  const { t } = useTranslation("settings");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const title = t("admin_reset_named", { name: account.name });

  return (
    <>
      <Button
        theme="dark"
        className="settings-admin__quiet"
        aria-label={title}
        onClick={() => setOpen(true)}
      >
        {t("admin_reset")}
      </Button>
      <Modal visible={open} title={title} onClose={close}>
        <ResetLink account={account} onDone={close} />
      </Modal>
    </>
  );
}

/** The link lives only in this state, so closing the window forgets it. */
function ResetLink({
  account: { id, name },
  onDone,
}: Readonly<{ account: AccountRow; onDone: () => void }>) {
  const { t } = useTranslation("settings");
  const { showErrorToast } = useToast();
  const copy = useCopyLink();
  const [link, setLink] = useState<string | null>(null);
  const [making, setMaking] = useState(false);

  const make = async () => {
    setMaking(true);
    try {
      setLink(await makeResetLink(id));
    } catch (err) {
      logger.error("Failed to make a password reset link", err);
      showErrorToast(t("admin_reset_failed", { name }));
    }
    setMaking(false);
  };

  return (
    <div className="confirmation-modal">
      {link && (
        <TextField
          label={t("admin_reset_link")}
          value={link}
          readOnly
          onFocus={(event) => event.target.select()}
        />
      )}
      <p className="confirmation-modal__description" role="status">
        {t(link ? "admin_reset_facts" : "admin_reset_explain", { name })}
      </p>
      <div className="confirmation-modal__actions">
        <Button theme="outline" onClick={onDone}>
          {t(link ? "admin_reset_done" : "admin_reset_cancel")}
        </Button>
        {/* One button for both steps, so the keyboard focus stays in place. */}
        <Button
          // Not "disabled", which would drop the keyboard focus.
          aria-disabled={making}
          onClick={() => !making && void (link ? copy(link) : make())}
        >
          {t(link ? "admin_link_copy" : "admin_reset_make")}
        </Button>
      </div>
    </div>
  );
}
