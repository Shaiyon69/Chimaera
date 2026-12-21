import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { levelDBService } from "@renderer/services/leveldb.service";
import { logger } from "@renderer/logger";
import type { DownloadSource } from "@types";
import { useAppDispatch } from "./redux";
import { setGenres, setTags } from "@renderer/features";

export function useCatalogue() {
  const dispatch = useAppDispatch();
  const { i18n } = useTranslation();

  const [downloadSources, setDownloadSources] = useState<DownloadSource[]>([]);

  const getSteamFilters = useCallback(async () => {
    const language = i18n.language.split("-")[0];
    const [english, local] = await Promise.all([
      window.electron.getSteamCatalogueTags("en"),
      language === "en"
        ? null
        : window.electron.getSteamCatalogueTags(i18n.language),
    ]);
    const localized = local ?? english;

    dispatch(setTags({ en: english.tags, [language]: localized.tags }));
    dispatch(setGenres({ en: english.genres, [language]: localized.genres }));
  }, [dispatch, i18n.language]);

  const getDownloadSources = useCallback(() => {
    levelDBService.values("downloadSources").then((results) => {
      const sources = results as DownloadSource[];
      setDownloadSources(sources.filter((source) => !!source.fingerprint));
    });
  }, []);

  useEffect(() => {
    getSteamFilters().catch((error) =>
      logger.error("Failed to load the Steam tags", error)
    );
    getDownloadSources();
  }, [getSteamFilters, getDownloadSources]);

  return { downloadSources };
}
