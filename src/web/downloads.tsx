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
  type System,
  SYSTEMS,
} from "./downloads-core";
import { deviceFrom } from "./join-core";

const ICONS = {
  windows: WindowsLogoIcon,
  linux: LinuxLogoIcon,
  android: AndroidLogoIcon,
};

/** For a visitor whose device has no Chimaera app: names the devices, with nothing to download. */
function SupportedDevices() {
  const { t } = useTranslation("web");

  return (
    <section className="downloads" aria-labelledby="devices-title">
      <h2 id="devices-title">{t("devices")}</h2>
      <p>{t("devices_body", { address: `${location.host}/download` })}</p>
      <ul>
        {SYSTEMS.map((system) => {
          const Icon = ICONS[system];
          return (
            <li key={system} className="downloads__row">
              <Icon size={24} aria-hidden />
              <span className="downloads__system">{t(system)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** `device` is the visitor's own system, listed first. */
function Downloads({ device }: Readonly<{ device?: System | null }>) {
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

  const systems = device
    ? [device, ...SYSTEMS.filter((system) => system !== device)]
    : SYSTEMS;

  let status = t("list_failed");
  if (loading) status = t("list_loading");
  else if (version) status = t("list_ready", { version });

  return (
    <section className="downloads" aria-labelledby="downloads-title">
      <h2 id="downloads-title">{t("downloads")}</h2>
      <p role="status">{status}</p>
      <ul>
        {systems.map((system) => {
          const Icon = ICONS[system];
          const onSkibidevs = links[system] === SKIBIDEVS_PAGE;
          const Action = onSkibidevs ? ArrowSquareOutIcon : DownloadSimpleIcon;
          return (
            <li key={system}>
              <a className="downloads__row" href={links[system]}>
                <Icon size={24} aria-hidden />
                <span className="downloads__system">
                  {t(system)}
                  {system === device && <small>{t("this_device")}</small>}
                </span>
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

/** The downloads that fit the visitor's device. */
export function GetChimaera() {
  const device = deviceFrom(navigator.userAgent);
  return device === "apple" ? (
    <SupportedDevices />
  ) : (
    <Downloads device={device} />
  );
}
