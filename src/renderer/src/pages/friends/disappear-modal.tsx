import { useTranslation } from "react-i18next";

import { DISAPPEAR_CHOICES } from "./messapp/disappearing-core";

interface DisappearModalProps {
  value: number;
  onChange: (ms: number) => void;
}

export function DisappearModal({
  value,
  onChange,
}: Readonly<DisappearModalProps>) {
  const { t } = useTranslation("messapp");
  return (
    <>
      <p className="friends__pane-hint">{t("disappearing_hint")}</p>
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
    </>
  );
}
