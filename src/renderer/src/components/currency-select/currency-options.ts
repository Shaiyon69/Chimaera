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

/** One option per currency, valued by country. A country outside the list keeps its own option. */
export const currencyOptions = (language: string, region: string | null) => {
  const names = new Intl.DisplayNames([language], { type: "currency" });
  const options = Object.entries(CURRENCY_COUNTRIES).map(([code, country]) => ({
    key: code,
    code,
    value: country,
    label: `${code} ${names.of(code) ?? ""}`,
  }));
  if (region && !options.some((option) => option.value === region)) {
    const label =
      new Intl.DisplayNames([language], { type: "region" }).of(region) ??
      region;
    options.unshift({ key: region, code: region, value: region, label });
  }
  return options;
};
