// Steam's store country for each currency it charges in.
const CURRENCY_COUNTRIES = {
  USD: "US",
  EUR: "DE",
  GBP: "GB",
  PHP: "PH",
  AED: "AE",
  AUD: "AU",
  BRL: "BR",
  CAD: "CA",
  CHF: "CH",
  CLP: "CL",
  CNY: "CN",
  COP: "CO",
  CRC: "CR",
  HKD: "HK",
  IDR: "ID",
  ILS: "IL",
  INR: "IN",
  JPY: "JP",
  KRW: "KR",
  KWD: "KW",
  KZT: "KZ",
  MXN: "MX",
  MYR: "MY",
  NOK: "NO",
  NZD: "NZ",
  PEN: "PE",
  PLN: "PL",
  QAR: "QA",
  SAR: "SA",
  SGD: "SG",
  THB: "TH",
  TWD: "TW",
  UAH: "UA",
  UYU: "UY",
  VND: "VN",
  ZAR: "ZA",
};

/** The sign a price is written with: "$" for USD, "₱" for PHP; the code when it has none. */
export const currencySymbol = (language: string, code: string) =>
  new Intl.NumberFormat(language, {
    style: "currency",
    currency: code,
    currencyDisplay: "narrowSymbol",
  })
    .formatToParts(0)
    .find((part) => part.type === "currency")?.value ?? code;

export interface CurrencyOption {
  key: string;
  code: string;
  /** Steam store country. */
  value: string;
  label: string;
  /** Full name alone, for the picker's second line. */
  name: string;
  /** null for a country outside the list: its currency is Steam's to pick. */
  symbol: string | null;
}

/** One option per currency, valued by country. A country outside the list keeps its own option. */
export const currencyOptions = (
  language: string,
  region: string | null
): CurrencyOption[] => {
  const names = new Intl.DisplayNames([language], { type: "currency" });
  const options: CurrencyOption[] = Object.entries(CURRENCY_COUNTRIES).map(
    ([code, country]) => {
      const name = names.of(code) ?? "";
      return {
        key: code,
        code,
        value: country,
        label: `${code} ${name}`,
        name,
        symbol: currencySymbol(language, code),
      };
    }
  );
  if (region && !options.some((option) => option.value === region)) {
    const label =
      new Intl.DisplayNames([language], { type: "region" }).of(region) ??
      region;
    options.unshift({
      key: region,
      code: region,
      value: region,
      label,
      name: label,
      symbol: null,
    });
  }
  return options;
};
