import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SteamNewsItem } from "@types";
import { useDate } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { SidebarSection } from "../sidebar-section/sidebar-section";
import "./steam-news-section.scss";

export function SteamNewsSection({ appId }: Readonly<{ appId: string }>) {
  const { t } = useTranslation("game_details");
  const { formatDate } = useDate();
  const [news, setNews] = useState<SteamNewsItem[]>([]);

  useEffect(() => {
    let isStale = false;
    setNews([]);
    window.electron
      .getSteamNews(appId)
      .then((items) => {
        if (!isStale) setNews(items);
      })
      .catch((error) => logger.error("Failed to load Steam news", error));
    return () => {
      isStale = true;
    };
  }, [appId]);

  if (news.length === 0) return null;

  return (
    <SidebarSection title={t("news")}>
      <ul className="steam-news">
        {news.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="steam-news__item"
              onClick={() => void window.electron.openExternal(item.url)}
            >
              <span className="steam-news__title">{item.title}</span>
              <span className="steam-news__meta">
                {item.isPatchNotes && (
                  <span className="steam-news__tag">{t("patch_notes")}</span>
                )}
                {formatDate(item.publishedAt)}
              </span>
              {item.summary && (
                <span className="steam-news__summary">{item.summary}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </SidebarSection>
  );
}
