import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import type { GameRepack, GameShop, Steam250Game } from "@types";

import { Button, ConfirmationModal } from "@renderer/components";
import { buildGameDetailsPath } from "@renderer/helpers";

import { Shuffle } from "lucide-react";

import { useTranslation } from "react-i18next";
import { SkeletonTheme } from "react-loading-skeleton";
import { GameDetailsSkeleton } from "./game-details-skeleton";

import { GameDetailsContent } from "./game-details-content";
import {
  GameDetailsContextConsumer,
  GameDetailsContextProvider,
} from "@renderer/context";
import { useDownloadActions } from "@renderer/hooks";
import { GameOptionsModal, RepacksModal } from "./modals";
import { Downloader, getDownloadersForUri, getRepackUriParts } from "@shared";
import "./game-details.scss";
import "./hero.scss";

export default function GameDetails() {
  const [randomGame, setRandomGame] = useState<Steam250Game | null>(null);
  const [randomizerLocked, setRandomizerLocked] = useState(false);

  const { objectId, shop } = useParams();
  const [searchParams] = useSearchParams();

  const fromRandomizer = searchParams.get("fromRandomizer");
  const gameTitle = searchParams.get("title");

  const { startDownload, addGameToQueue } = useDownloadActions();

  const { t } = useTranslation("game_details");

  const navigate = useNavigate();

  useEffect(() => {
    if (shop !== "steam" || !objectId) return;

    void window.electron.syncSteamGameOnGamePage(objectId).catch(() => {});
  }, [objectId, shop]);

  useEffect(() => {
    setRandomGame(null);
    window.electron.getRandomGame().then((randomGame) => {
      setRandomGame(randomGame);
    });
  }, [objectId]);

  const handleRandomizerClick = () => {
    if (randomGame) {
      navigate(
        buildGameDetailsPath(
          { ...randomGame, shop: "steam" },
          { fromRandomizer: "1" }
        )
      );

      setRandomizerLocked(true);

      const zero = performance.now();

      requestAnimationFrame(function animateLock(time) {
        if (time - zero <= 1000) {
          requestAnimationFrame(animateLock);
        } else {
          setRandomizerLocked(false);
        }
      });
    }
  };

  const selectRepackUri = (repack: GameRepack, downloader: Downloader) =>
    repack.uris.find((uri) => getDownloadersForUri(uri).includes(downloader))!;

  return (
    <GameDetailsContextProvider
      gameTitle={gameTitle!}
      shop={shop! as GameShop}
      objectId={objectId!}
    >
      <GameDetailsContextConsumer>
        {({
          canShowPage,
          game,
          gameTitle,
          shop,
          showRepacksModal,
          showGameOptionsModal,
          gameOptionsInitialCategory,
          hasNSFWContentBlocked,
          setHasNSFWContentBlocked,
          updateGame,
          setShowRepacksModal,
          setShowGameOptionsModal,
          setGameOptionsInitialCategory, // ADD THIS
        }) => {
          const handleStartDownload = async (
            repack: GameRepack,
            downloader: Downloader,
            downloadPath: string,
            automaticallyExtract: boolean,
            addToQueueOnly = false,
            fileIndices?: number[],
            selectedFilesSize?: number | null,
            automaticallyDeleteArchiveFiles = false,
            signal?: AbortSignal
          ) => {
            const uri = selectRepackUri(repack, downloader);
            const payload = {
              objectId: objectId!,
              title: gameTitle,
              downloader,
              shop,
              downloadPath,
              uri,
              parts: getRepackUriParts(repack, uri),
              automaticallyExtract,
              automaticallyDeleteArchiveFiles,
              fileSize: repack.fileSize,
              fileIndices,
              selectedFilesSize,
            };

            const response = addToQueueOnly
              ? await addGameToQueue(payload, signal)
              : await startDownload(payload, signal);

            if (response.ok) {
              await updateGame();
              setShowRepacksModal(false);
              setShowGameOptionsModal(false);
              setGameOptionsInitialCategory("general");
            }

            return response;
          };

          const handleNSFWContentRefuse = () => {
            setHasNSFWContentBlocked(false);
            navigate(-1);
          };

          return (
            <SkeletonTheme baseColor="#0c0c0c" highlightColor="#444">
              {canShowPage ? <GameDetailsContent /> : <GameDetailsSkeleton />}

              <RepacksModal
                visible={showRepacksModal}
                startDownload={handleStartDownload}
                onClose={() => setShowRepacksModal(false)}
              />

              <ConfirmationModal
                visible={hasNSFWContentBlocked}
                onClose={handleNSFWContentRefuse}
                title={t("nsfw_content_title")}
                descriptionText={t("nsfw_content_description", {
                  title: gameTitle,
                })}
                confirmButtonLabel={t("allow_nsfw_content")}
                cancelButtonLabel={t("refuse_nsfw_content")}
                onConfirm={() => setHasNSFWContentBlocked(false)}
                clickOutsideToClose={false}
              />

              {game && (
                <GameOptionsModal
                  visible={showGameOptionsModal}
                  game={game}
                  onClose={() => {
                    setShowGameOptionsModal(false);
                    setGameOptionsInitialCategory("general");
                  }}
                  initialCategory={gameOptionsInitialCategory}
                  onNavigateHome={() => navigate("/")}
                />
              )}

              {fromRandomizer && (
                <Button
                  className="game-details__randomizer-button"
                  onClick={handleRandomizerClick}
                  theme="outline"
                  disabled={!randomGame || randomizerLocked}
                >
                  <Shuffle size={15} color="#e8c77d" aria-hidden="true" />
                  {t("next_suggestion")}
                </Button>
              )}
            </SkeletonTheme>
          );
        }}
      </GameDetailsContextConsumer>
    </GameDetailsContextProvider>
  );
}
