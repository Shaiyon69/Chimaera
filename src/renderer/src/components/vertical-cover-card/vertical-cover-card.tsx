import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { iconImage } from "@shared";

import {
  isAnimatedCoverCandidate,
  useAnimatedSourceWarmup,
  useAppSelector,
  useCoverPoster,
} from "@renderer/hooks";
import { ArtFallback } from "../art-fallback/art-fallback";
import { getVerticalCoverCardImageSources } from "./vertical-cover-card-image-sources";

import "./vertical-cover-card.scss";

export interface VerticalCoverCardProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  gameTitle: string;
  coverImageUrls: readonly (string | null | undefined)[];
  children?: ReactNode;
  useClassicsLayout?: boolean;
  showTitleTooltip?: boolean;
}

const COVER_SIZE = 300;

export function VerticalCoverCard({
  gameTitle,
  coverImageUrls,
  children,
  useClassicsLayout = false,
  showTitleTooltip = true,
  className,
  onMouseEnter,
  onMouseLeave,
  ...buttonProps
}: Readonly<VerticalCoverCardProps>) {
  const imageSources = getVerticalCoverCardImageSources(coverImageUrls);
  const imageSourcesKey = imageSources.join("\u0000");
  const [imageIndex, setImageIndex] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const failedImageSourcesRef = useRef(new Set<string>());
  const coverImageUrl = imageSources[imageIndex];
  const userPreferences = useAppSelector(
    (state) => state.userPreferences.value
  );
  const autoplayAnimatedArtwork =
    userPreferences?.autoplayAnimatedArtwork ?? false;
  const isAnimatedCover = isAnimatedCoverCandidate(coverImageUrl);
  const coverPoster = useCoverPoster(coverImageUrl, isAnimatedCover);
  const shouldHoldFrame =
    isAnimatedCover && !isHovered && !autoplayAnimatedArtwork;
  const isAwaitingPoster = shouldHoldFrame && coverPoster === undefined;

  useAnimatedSourceWarmup(
    coverImageUrl,
    isAnimatedCover && !autoplayAnimatedArtwork && Boolean(coverPoster)
  );
  const displayCoverUrl = iconImage(
    (shouldHoldFrame && coverPoster ? coverPoster : coverImageUrl) ?? undefined,
    COVER_SIZE
  );

  useEffect(() => {
    failedImageSourcesRef.current.clear();
    setImageIndex(0);
  }, [imageSourcesKey]);

  const handleImageError = () => {
    if (!coverImageUrl || failedImageSourcesRef.current.has(coverImageUrl)) {
      return;
    }

    failedImageSourcesRef.current.add(coverImageUrl);
    setImageIndex((currentIndex) => currentIndex + 1);
  };

  const renderCoverMedia = () => {
    if (isAwaitingPoster) {
      return <div className="vertical-cover-card__placeholder" />;
    }

    if (!displayCoverUrl) {
      return (
        <div className="vertical-cover-card__placeholder">
          <ArtFallback title={gameTitle} />
        </div>
      );
    }

    if (useClassicsLayout) {
      return (
        <div className="vertical-cover-card__classics-cover">
          <img
            src={displayCoverUrl}
            alt=""
            aria-hidden="true"
            className="vertical-cover-card__classics-backdrop"
            loading="lazy"
            decoding="async"
            onError={handleImageError}
          />
          <img
            src={displayCoverUrl}
            alt={gameTitle}
            className="vertical-cover-card__classics-image"
            loading="lazy"
            decoding="async"
            onError={handleImageError}
          />
        </div>
      );
    }

    return (
      <img
        src={displayCoverUrl}
        alt={gameTitle}
        className="vertical-cover-card__image"
        loading="lazy"
        decoding="async"
        onError={handleImageError}
      />
    );
  };

  return (
    <button
      {...buttonProps}
      type="button"
      className={["vertical-cover-card", className].filter(Boolean).join(" ")}
      aria-label={buttonProps["aria-label"] ?? gameTitle}
      title={showTitleTooltip ? (buttonProps.title ?? gameTitle) : undefined}
      onMouseEnter={(event) => {
        setIsHovered(true);
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        setIsHovered(false);
        onMouseLeave?.(event);
      }}
    >
      {children}
      {renderCoverMedia()}
    </button>
  );
}
