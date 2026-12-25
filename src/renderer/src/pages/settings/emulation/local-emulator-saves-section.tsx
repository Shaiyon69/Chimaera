import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArchiveIcon, QuestionIcon, SyncIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";
import { getSkuRegion, getSkuRegionFlag } from "@renderer/helpers";
import { formatBytes } from "@shared";
import type {
  EmulationSavePlatform,
  EmulatorConfig,
  MemoryCardSaveRecord,
} from "@types";

import { EmulationBackups, useEmulationBackups } from "./emulation-backups";

interface Props {
  config: EmulatorConfig;
}

const saveKey = (save: MemoryCardSaveRecord): string =>
  `${save.cardFilePath}::${save.folderName}`;

const localSavePlatforms = (
  system: EmulatorConfig["system"]
): Array<Extract<EmulationSavePlatform, "psp" | "gamecube" | "wii">> =>
  system === "psp" ? ["psp"] : ["gamecube", "wii"];

interface LocalSaveItem {
  platform: Extract<EmulationSavePlatform, "psp" | "gamecube" | "wii">;
  save: MemoryCardSaveRecord;
}

const localSaveKey = ({ platform, save }: LocalSaveItem): string =>
  `${platform}::${saveKey(save)}`;

export function LocalEmulatorSavesSection({ config }: Readonly<Props>) {
  const { t } = useTranslation("settings");
  const platforms = useMemo(
    () => localSavePlatforms(config.system),
    [config.system]
  );

  const [saves, setSaves] = useState<LocalSaveItem[]>([]);
  const [loading, setLoading] = useState(false);
  const { backups, reload, backUp, backingUp } = useEmulationBackups(platforms);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const groups = await Promise.all(
        platforms.map(async (platform) =>
          (await window.electron.listLocalEmulationSaves(platform)).map(
            (save) => ({ platform, save })
          )
        )
      );
      setSaves(groups.flat());
    } finally {
      setLoading(false);
    }
  }, [platforms]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="emulator-detail__section">
      <header className="emulator-detail__section-header">
        <div className="emulator-detail__section-text">
          <div className="emulator-detail__section-title-row">
            <h3>{t("local_emulator_saves_section_title")}</h3>
          </div>
          <p>{t("local_emulator_saves_section_description")}</p>
        </div>
        <div className="emulator-detail__section-actions">
          <Button theme="outline" onClick={load} disabled={loading}>
            <SyncIcon
              size={13}
              className={
                loading ? "emulator-detail__redetect-icon--spinning" : ""
              }
            />
            <span>{t("cloud_refresh")}</span>
          </Button>
        </div>
      </header>

      {saves.length === 0 ? (
        <p className="emulator-detail__empty">{t("no_local_emulator_saves")}</p>
      ) : (
        <div className="emulator-detail__memcard-grid">
          {saves.map((item) => {
            const { platform, save } = item;
            const key = localSaveKey(item);
            const cover = save.libraryImageUrl ?? save.iconUrl;
            const title = save.title ?? save.folderName;
            const region = save.sku ? getSkuRegion(save.sku) : null;
            const mapped = save.objectId !== null;
            const metadata = [
              platform === "psp" ? null : save.cardLabel,
              formatBytes(save.sizeBytes),
              t(
                save.fileCount === 1
                  ? "memcard_files_count_one"
                  : "memcard_files_count_other",
                { count: save.fileCount }
              ),
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <div key={key} className="emulator-detail__memcard-card">
                <div className="emulator-detail__memcard-cover">
                  {cover ? (
                    <img src={cover} alt={title} loading="lazy" />
                  ) : (
                    <div className="emulator-detail__memcard-cover-placeholder">
                      <QuestionIcon size={20} />
                    </div>
                  )}
                </div>

                <div className="emulator-detail__memcard-info">
                  <span
                    className="emulator-detail__memcard-title"
                    title={title}
                  >
                    {title}
                  </span>
                  <span className="emulator-detail__memcard-sub">
                    {region && (
                      <img
                        className="emulator-detail__memcard-flag"
                        src={getSkuRegionFlag(region)}
                        alt={region}
                        title={region}
                      />
                    )}
                    {save.sku ?? save.folderName}
                    {!mapped && ` · ${t("setup_match_unmatched")}`}
                  </span>
                  <span
                    className="emulator-detail__memcard-meta"
                    title={save.cardFilePath}
                  >
                    {metadata}
                  </span>
                </div>
                <button
                  type="button"
                  className="emulator-detail__memcard-backup-all"
                  onClick={() => backUp(platform, save.cardFilePath, title)}
                  disabled={backingUp !== null}
                  aria-label={t("emulation_backup_create_name", {
                    name: title,
                  })}
                >
                  <ArchiveIcon size={14} />
                  {t("emulation_backup_create")}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <EmulationBackups
        backups={backups}
        onChange={reload}
        onRestored={() => void load()}
      />
    </section>
  );
}
