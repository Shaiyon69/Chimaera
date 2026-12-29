import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Modal, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { klipyGif } from "./messapp/klipy-core";

const API_KEY = import.meta.env.RENDERER_VITE_KLIPY_API_KEY;
const CUSTOMER_KEY = "messapp:klipy-customer";
const TYPING_PAUSE_MS = 350;

export const GIFS_ENABLED = Boolean(API_KEY);

interface Gif {
  id: number | string;
  title?: string;
  file?: Partial<Record<"sm" | "md" | "hd", { gif?: { url?: string } }>>;
}

/** KLIPY wants an id per user. A random one per device keeps the account out of it. */
const customerId = () => {
  let id = localStorage.getItem(CUSTOMER_KEY);
  if (!id) localStorage.setItem(CUSTOMER_KEY, (id = crypto.randomUUID()));
  return id;
};

const searchGifs = async (query: string, signal: AbortSignal) => {
  const params = new URLSearchParams({
    per_page: "24",
    customer_id: customerId(),
    content_filter: "medium",
  });
  if (query) params.set("q", query);
  const response = await fetch(
    `https://api.klipy.com/api/v1/${encodeURIComponent(API_KEY)}/gifs/${query ? "search" : "trending"}?${params}`,
    { signal }
  );
  if (!response.ok) throw new Error(`GIF search: HTTP ${response.status}`);
  const found = (await response.json()).data?.data;
  return Array.isArray(found) ? (found as Gif[]) : [];
};

interface GifModalProps {
  visible: boolean;
  /** Gets the GIF's address, which is the whole message. */
  onPick: (address: string) => void;
  onClose: () => void;
}

/** Finds a GIF. KLIPY wants its GIFs shown from its own address, so that is what gets sent. */
export function GifModal({
  visible,
  onPick,
  onClose,
}: Readonly<GifModalProps>) {
  const { t } = useTranslation("messapp");
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<Gif[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const search = async () => {
      setError(false);
      try {
        setGifs(await searchGifs(query.trim(), controller.signal));
      } catch (err) {
        if (controller.signal.aborted) return;
        logger.error("Failed to search GIFs", err);
        setError(true);
      }
    };
    const timer = setTimeout(search, query ? TYPING_PAUSE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [visible, query]);

  return (
    <Modal visible={visible} title={t("attach_gif")} onClose={onClose}>
      <div className="friends__gifs">
        <TextField
          type="search"
          aria-label={t("search_gifs")}
          placeholder={t("search_gifs")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {error && (
          <p className="friends__error" role="alert">
            {t("gifs_failed")}
          </p>
        )}
        <div className="friends__gif-list" aria-busy={!gifs}>
          {gifs?.length === 0 && (
            <p className="friends__empty">{t("no_gifs")}</p>
          )}
          {gifs?.map(({ id, title, file }) => {
            const shown = klipyGif(file?.sm?.gif?.url ?? file?.md?.gif?.url);
            const sent = klipyGif(file?.md?.gif?.url ?? file?.hd?.gif?.url);
            if (!shown || !sent) return null;
            return (
              <button key={id} type="button" onClick={() => onPick(sent)}>
                <img src={shown} alt={title || "GIF"} loading="lazy" />
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="friends__link"
          onClick={() => void window.electron.openExternal("https://klipy.com")}
        >
          {t("powered_by_klipy")}
        </button>
      </div>
    </Modal>
  );
}
