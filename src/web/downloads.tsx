import {
  AndroidLogoIcon,
  ArrowSquareOutIcon,
  DownloadSimpleIcon,
  LinuxLogoIcon,
  WindowsLogoIcon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  newestDownloads,
  RELEASE_LIST,
  SKIBIDEVS_PAGE,
  SYSTEMS,
} from "./downloads-core";

const ICONS = {
  windows: WindowsLogoIcon,
  linux: LinuxLogoIcon,
  android: AndroidLogoIcon,
};

export function Downloads() {
  const { t } = useTranslation("web");
  const [list, setList] = useState<unknown>();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(RELEASE_LIST, { signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then(setList)
      // The links already open the Skibidevs page, so a failed list needs no more than the text.
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, []);

  const { version, links } = newestDownloads(list);

  let status = t("list_failed");
  if (loading) status = t("list_loading");
  else if (version) status = t("list_ready", { version });

  return (
    <section className="downloads" aria-labelledby="downloads-title">
      <h2 id="downloads-title">{t("downloads")}</h2>
      <p role="status">{status}</p>
      <ul>
        {SYSTEMS.map((system) => {
          const Icon = ICONS[system];
          const onSkibidevs = links[system] === SKIBIDEVS_PAGE;
          const Action = onSkibidevs ? ArrowSquareOutIcon : DownloadSimpleIcon;
          return (
            <li key={system}>
              <a href={links[system]}>
                <Icon size={24} aria-hidden />
                <span className="downloads__system">{t(system)}</span>
                {!loading && (
                  <>
                    <span className="downloads__action">
                      {t(onSkibidevs ? "file_on_skibidevs" : "file_ready")}
                    </span>
                    <Action size={20} aria-hidden />
                  </>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
