import "./styles.scss";

import cn from "classnames";
import type { MouseEventHandler, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { OwnedTag } from "@renderer/components/price-tag/price-tag";

export interface HorizontalStoreGameCardProps {
  coverImageUrl?: string | null;
  gameTitle: string;
  downloadSourceCount: number;
  /** Replaces the download sources line, e.g. with a price. */
  subtitle?: ReactNode;
  owned?: boolean;
  forceHovered?: boolean;
  className?: string;
  onClick?: () => void;
  onContextMenu?: MouseEventHandler<HTMLElement>;
  onCoverImageError?: () => void;
}

export function HorizontalStoreGameCard({
  coverImageUrl,
  gameTitle,
  downloadSourceCount,
  subtitle,
  owned = false,
  forceHovered = false,
  className,
  onClick,
  onContextMenu,
  onCoverImageError,
}: Readonly<HorizontalStoreGameCardProps>) {
  const { t } = useTranslation("big_picture");
  const rootClassName = cn("horizontal-store-game-card", className, {
    "horizontal-store-game-card--force-hovered": forceHovered,
  });
  const TitleTag = onClick == null ? "h3" : "span";

  const inner = (
    <>
      <div className="horizontal-store-game-card__cover">
        {coverImageUrl ? (
          <img
            src={coverImageUrl}
            alt={gameTitle}
            draggable={false}
            onError={onCoverImageError}
          />
        ) : (
          <div
            className="horizontal-store-game-card__cover-placeholder"
            aria-hidden="true"
          />
        )}
      </div>

      <div className="horizontal-store-game-card__body">
        <div className="owned-row">
          <TitleTag className="horizontal-store-game-card__title">
            {gameTitle}
          </TitleTag>
          {owned && <OwnedTag bigPicture />}
        </div>
        <p className="horizontal-store-game-card__subtitle">
          {subtitle ??
            t("download_sources_count", {
              count: Math.max(0, downloadSourceCount),
            })}
        </p>
      </div>
    </>
  );

  if (onClick == null) {
    return (
      <div className={rootClassName} onContextMenu={onContextMenu}>
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      className={rootClassName}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      {inner}
    </button>
  );
}
