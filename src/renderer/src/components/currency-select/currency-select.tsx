import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, SearchIcon } from "@primer/octicons-react";
import { Coins } from "lucide-react";
import { logger } from "@renderer/logger";
import { usePriceRegion } from "@renderer/hooks/use-price-region";
import { Modal } from "../modal/modal";
import { currencyOptions, type CurrencyOption } from "./currency-options";

import "./currency-select.scss";

/** The currency's own sign in a round badge; Coins when the store picks it (no symbol). */
function CurrencyBadge({ option }: Readonly<{ option?: CurrencyOption }>) {
  if (!option?.symbol) return <Coins size={18} aria-hidden="true" />;
  return (
    <span
      className="currency-select__symbol"
      // Long signs ("CHF", "R$") shrink to fit the circle.
      data-length={Math.min(option.symbol.length, 3)}
      aria-hidden="true"
    >
      {option.symbol}
    </span>
  );
}

/** The store's currency: a round button with its sign, opening a searchable list. */
export function CurrencySelect() {
  const { t, i18n } = useTranslation("store_prices");
  const region = usePriceRegion();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const options = useMemo(
    () => currencyOptions(i18n.language, region),
    [i18n.language, region]
  );

  if (!region) return null;

  const current = options.find((option) => option.value === region);
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? options.filter((option) =>
        `${option.code} ${option.name} ${option.symbol ?? ""}`
          .toLowerCase()
          .includes(needle)
      )
    : options;

  const pick = (value: string) => {
    setOpen(false);
    window.electron
      .updateUserPreferences({ priceRegion: value })
      .catch((error) => logger.error("Failed to set currency", error));
  };

  return (
    <>
      <button
        type="button"
        className="currency-select"
        title={`${t("currency")}: ${current?.code ?? ""}`}
        aria-label={`${t("currency")}: ${current?.label ?? ""}`}
        onClick={() => {
          setQuery("");
          setOpen(true);
        }}
      >
        <CurrencyBadge option={current} />
      </button>

      <Modal
        visible={open}
        title={t("currency")}
        onClose={() => setOpen(false)}
        className="currency-picker"
        noContentPadding
      >
        <label className="currency-picker__search">
          <SearchIcon size={16} />
          <input
            type="search"
            value={query}
            placeholder={t("search_currency")}
            aria-label={t("search_currency")}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <ul className="currency-picker__list">
          {shown.map((option) => {
            const selected = option.value === region;
            return (
              <li key={option.key}>
                <button
                  type="button"
                  className="currency-picker__option"
                  aria-pressed={selected}
                  onClick={() => pick(option.value)}
                >
                  <span className="currency-picker__badge">
                    <CurrencyBadge option={option} />
                  </span>
                  <span className="currency-picker__text">
                    <span className="currency-picker__code">{option.code}</span>
                    <span className="currency-picker__name">{option.name}</span>
                  </span>
                  {selected && <CheckIcon size={18} />}
                </button>
              </li>
            );
          })}
          {shown.length === 0 && (
            <li className="currency-picker__empty">{t("no_currency")}</li>
          )}
        </ul>
      </Modal>
    </>
  );
}
