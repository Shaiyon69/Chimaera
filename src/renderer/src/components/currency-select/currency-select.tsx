import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown } from "lucide-react";
import { logger } from "@renderer/logger";
import { usePriceRegion } from "@renderer/hooks/use-price-region";
import { currencyOptions } from "./currency-options";

import "./currency-select.scss";

/** The store's currency: shows the code, and the select under it lists full names. */
export function CurrencySelect() {
  const { t, i18n } = useTranslation("store_prices");
  const region = usePriceRegion();
  const options = useMemo(
    () => currencyOptions(i18n.language, region),
    [i18n.language, region]
  );

  if (!region) return null;

  return (
    <span className="currency-select" title={t("currency")}>
      <span aria-hidden="true">
        {options.find((option) => option.value === region)?.code}
      </span>
      <ChevronDown size={16} aria-hidden="true" />
      <select
        className="currency-select__native"
        aria-label={t("currency")}
        value={region}
        onChange={(event) => {
          window.electron
            .updateUserPreferences({ priceRegion: event.target.value })
            .catch((error) => logger.error("Failed to set currency", error));
        }}
      >
        {options.map((option) => (
          <option key={option.key} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}
