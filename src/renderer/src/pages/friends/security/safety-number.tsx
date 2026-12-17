import { useTranslation } from "react-i18next";
import { VerifiedIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";

interface SafetyNumberProps {
  name: string;
  /** 12 groups of 5 digits, the same on both sides. */
  number: string;
  verified: boolean;
  onVerifiedChange: (verified: boolean) => void;
}

export function SafetyNumber({
  name,
  number,
  verified,
  onVerifiedChange,
}: Readonly<SafetyNumberProps>) {
  const { t } = useTranslation("chat_security");

  return (
    <div className="chat-security__page">
      <div className="chat-security__intro">
        <h2>{t("safety_title", { name })}</h2>
        <p>{t("safety_description", { name })}</p>
      </div>

      <div className="chat-security__code">
        {number.split(" ").map((group, index) => (
          <span key={`${index}-${group}`}>{group}</span>
        ))}
      </div>

      {verified && (
        <p className="chat-security__verified" role="status">
          <VerifiedIcon size={16} />
          {t("verified", { name })}
        </p>
      )}
      <div className="chat-security__actions">
        <Button
          theme={verified ? "outline" : "primary"}
          onClick={() => onVerifiedChange(!verified)}
        >
          {t(verified ? "unverify" : "verify")}
        </Button>
      </div>
      {!verified && (
        <p className="chat-security__text">{t("safety_mismatch", { name })}</p>
      )}
    </div>
  );
}
