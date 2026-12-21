import { useTranslation } from "react-i18next";
import cn from "classnames";
import type { GamePriceEntry } from "@types";

import "./price-tag.scss";

export interface PriceTagProps {
  entry: GamePriceEntry | undefined;
  /** Owned games skip the "not for sale" note; OwnedTag marks them by the title. */
  owned?: boolean;
  /** Adds "| Until <date>" after a sale price. */
  showSaleEnd?: boolean;
  className?: string;
  /** Big Picture keeps its strings in its own namespace, keyed `price_<key>`. */
  bigPicture?: boolean;
}

/** Sits at the right of a game's title, inside an `owned-row`. */
export function OwnedTag({ bigPicture = false }: { bigPicture?: boolean }) {
  const { t } = useTranslation(bigPicture ? "big_picture" : "store_prices");
  return (
    <span className="owned-tag">{t(bigPicture ? "price_owned" : "owned")}</span>
  );
}

/** Steam price: NN% badge, struck original, sale price. Nothing while loading. */
export function PriceTag({
  entry,
  owned = false,
  showSaleEnd = false,
  className,
  bigPicture = false,
}: PriceTagProps) {
  const { t: translate, i18n } = useTranslation(
    bigPicture ? "big_picture" : "store_prices"
  );
  const t = (key: string, vars?: Record<string, unknown>) =>
    translate(bigPicture ? `price_${key}` : key, vars);
  if (!entry) return null;

  const price = entry.price;
  const onSale = (price?.discountPercent ?? 0) > 0;
  const label = entry.isFree
    ? t("free")
    : price
      ? (price.formattedFinal ?? null)
      : null;
  // A missing price says why, instead of looking like it failed to load.
  const noPrice =
    label || owned
      ? null
      : t(entry.isComingSoon ? "coming_soon" : "not_for_sale");

  if (!label && !noPrice) return null;

  return (
    <span className={cn("price-tag", className)}>
      {onSale && price && (
        <span className="price-tag__discount">
          {t("discount", { percent: price.discountPercent })}
        </span>
      )}
      {onSale && price?.formattedInitial && (
        <s
          className="price-tag__initial"
          aria-label={t("was", { price: price.formattedInitial })}
        >
          {price.formattedInitial}
        </s>
      )}
      {label && <span className="price-tag__final">{label}</span>}
      {noPrice && <span className="price-tag__none">{noPrice}</span>}
      {showSaleEnd && onSale && price?.saleEndsAt && (
        <span className="price-tag__ends">
          <span aria-hidden="true">| </span>
          {t("sale_ends", {
            date: new Date(price.saleEndsAt).toLocaleDateString(i18n.language, {
              month: "short",
              day: "numeric",
            }),
          })}
        </span>
      )}
    </span>
  );
}
