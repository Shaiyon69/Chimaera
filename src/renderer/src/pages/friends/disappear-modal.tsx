import { useTranslation } from "react-i18next";

import { Modal } from "@renderer/components";
import { DISAPPEAR_CHOICES } from "./messapp/disappearing-core";

interface DisappearModalProps {
  visible: boolean;
  value: number;
  onChange: (ms: number) => void;
  onClose: () => void;
}

export function DisappearModal({
  visible,
  value,
  onChange,
  onClose,
}: Readonly<DisappearModalProps>) {
  const { t } = useTranslation("messapp");
  return (
    <Modal
      visible={visible}
      title={t("disappearing")}
      description={t("disappearing_hint")}
      onClose={onClose}
    >
      <div
        className="friends__timers"
        role="radiogroup"
        aria-label={t("disappearing")}
      >
        {DISAPPEAR_CHOICES.map(({ ms, key }) => (
          <label key={key}>
            <input
              type="radio"
              name="disappear"
              checked={value === ms}
              onChange={() => onChange(ms)}
            />
            {t(key)}
          </label>
        ))}
      </div>
    </Modal>
  );
}
