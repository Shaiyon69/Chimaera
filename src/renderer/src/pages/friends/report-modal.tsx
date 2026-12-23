import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, SelectField } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { sendReport } from "./messapp/api";
import { isNetworkError } from "./messapp/errors";
import {
  MAX_DETAILS,
  REPORT_REASONS,
  type ReportReason,
  type ReportTarget,
} from "./messapp/report-core";

interface ReportModalProps {
  userId: string;
  target: ReportTarget;
  /** Who wrote the message, or who is reported. */
  name: string;
  onClose: () => void;
}

export function ReportModal({
  userId,
  target,
  name,
  onClose,
}: Readonly<ReportModalProps>) {
  const { t } = useTranslation("messapp");
  const { showSuccessToast } = useToast();
  const [reason, setReason] = useState<ReportReason>(REPORT_REASONS[0]);
  const [details, setDetails] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isMessage = target.type === "message";

  const send = async () => {
    setSending(true);
    setError(null);
    try {
      const isNew = await sendReport(userId, target, reason, details);
      showSuccessToast(t(isNew ? "report_sent" : "report_already_sent"));
      onClose();
    } catch (err) {
      logger.error("Failed to send a report", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
      setSending(false);
    }
  };

  return (
    <Modal
      visible
      title={t(isMessage ? "report_message" : "report_named", { name })}
      description={t(isMessage ? "report_message_hint" : "report_user_hint", {
        name,
      })}
      onClose={onClose}
    >
      <form
        className="friends__report"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <SelectField
          label={t("report_reason")}
          value={reason}
          options={REPORT_REASONS.map((value) => ({
            key: value,
            value,
            label: t(`report_reason_${value}`),
          }))}
          onChange={(event) => setReason(event.target.value as ReportReason)}
        />
        <label>
          <span>{t("report_details")}</span>
          <textarea
            value={details}
            maxLength={MAX_DETAILS}
            rows={4}
            onChange={(event) => setDetails(event.target.value)}
          />
        </label>
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        <div className="friends__report-actions">
          <Button type="button" theme="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" disabled={sending}>
            {t("report_send")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
