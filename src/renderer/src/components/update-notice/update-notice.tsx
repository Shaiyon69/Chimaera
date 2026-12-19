import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { SyncIcon } from "@primer/octicons-react";
import { Link } from "../link/link";
import "./update-notice.scss";
import type { AppUpdaterEvent } from "@types";

const releasesPageUrl = "https://shaiyon69.github.io/Skibidevs/apptic/";

export function UpdateNotice() {
  const [isReadyToInstall, setIsReadyToInstall] = useState(false);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [isAutoInstallAvailable, setIsAutoInstallAvailable] = useState(false);

  const { t } = useTranslation("header");

  const handleClickInstallUpdate = () => {
    window.electron.restartAndInstallUpdate();
  };

  useEffect(() => {
    const unsubscribe = window.electron.onAutoUpdaterEvent(
      (event: AppUpdaterEvent) => {
        if (event.type == "update-available") {
          setNewVersion(event.info.version);
        }

        if (event.type == "update-downloaded") {
          setIsReadyToInstall(true);
        }
      }
    );

    window.electron.checkForUpdates().then((isAutoInstallAvailable) => {
      setIsAutoInstallAvailable(isAutoInstallAvailable);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  if (!newVersion) return null;

  const label = (
    <>
      <SyncIcon size={12} />
      {t("update_available", { version: newVersion })}
    </>
  );

  if (!isAutoInstallAvailable) {
    return (
      <Link
        to={releasesPageUrl}
        className="update-notice"
        title={t("version_available_download", { version: newVersion })}
      >
        {label}
      </Link>
    );
  }

  if (isReadyToInstall) {
    return (
      <button
        type="button"
        className="update-notice"
        onClick={handleClickInstallUpdate}
        title={t("version_available_install", { version: newVersion })}
      >
        {label}
      </button>
    );
  }

  return null;
}
