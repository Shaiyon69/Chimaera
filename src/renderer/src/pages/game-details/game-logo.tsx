import { LogoArt } from "@renderer/components/game-art/logo-art";
import type { Game, ShopDetailsWithAssets } from "@types";

interface GameLogoProps {
  game: Game | null;
  shopDetails: ShopDetailsWithAssets | null;
}

const getImageWithCustomPriority = (
  customUrl: string | null | undefined,
  originalUrl: string | null | undefined,
  fallbackUrl?: string | null | undefined
) => {
  return customUrl || originalUrl || fallbackUrl || "";
};

export function GameLogo({ game, shopDetails }: Readonly<GameLogoProps>) {
  const isCustomGame = game?.shop === "custom";

  const logoImage = isCustomGame
    ? game?.logoImageUrl || shopDetails?.assets?.logoImageUrl || ""
    : getImageWithCustomPriority(
        game?.customLogoImageUrl,
        shopDetails?.assets?.logoImageUrl
      );

  const title = game?.title || shopDetails?.name || "";

  if (logoImage) {
    return (
      <LogoArt
        sources={[logoImage]}
        className="game-details__game-logo"
        alt={title}
        fallback={<span className="game-details__game-logo-text">{title}</span>}
      />
    );
  }

  return <div className="game-details__game-logo-text">{title}</div>;
}
