import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, CopyIcon, DownloadIcon } from "@primer/octicons-react";

import { Button, CheckboxField } from "@renderer/components";

interface RecoveryCodeProps {
  code: string;
  onCopy: () => Promise<void>;
  onSave: () => void;
  onDone: () => void;
}

/** Shows a new recovery code. It is never shown again, so leaving needs a confirmation. */
export function RecoveryCode({
  code,
  onCopy,
  onSave,
  onDone,
}: Readonly<RecoveryCodeProps>) {
  const { t } = useTranslation("chat_security");
  const [copied, setCopied] = useState(false);
  const [stored, setStored] = useState(false);

  return (
    <div className="chat-security__page">
      <div className="chat-security__intro">
        <h2>{t("recovery_title")}</h2>
        <p>{t("recovery_description")}</p>
      </div>

      <div className="chat-security__code">
        {code.split("-").map((group, index) => (
          <span key={`${index}-${group}`}>{group}</span>
        ))}
      </div>

      <div className="chat-security__actions">
        <Button
          theme="outline"
          onClick={() => void onCopy().then(() => setCopied(true))}
        >
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
          <span aria-live="polite">{t(copied ? "copied" : "copy_code")}</span>
        </Button>
        <Button theme="outline" onClick={onSave}>
          <DownloadIcon size={16} />
          {t("save_file")}
        </Button>
      </div>

      <p className="chat-security__text">{t("recovery_warning")}</p>

      <CheckboxField
        label={t("recovery_stored")}
        checked={stored}
        onChange={(event) => setStored(event.target.checked)}
      />
      <div className="chat-security__actions">
        <Button disabled={!stored} onClick={onDone}>
          {t("continue")}
        </Button>
      </div>
    </div>
  );
}
