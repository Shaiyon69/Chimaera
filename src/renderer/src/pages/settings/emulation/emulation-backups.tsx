import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HistoryIcon, PencilIcon, TrashIcon } from "@primer/octicons-react";

import {
  Button,
  ConfirmationModal,
  Modal,
  TextField,
} from "@renderer/components";
import { useDate, useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { formatBytes } from "@shared";
import type { EmulationBackup, EmulationSavePlatform } from "@types";

const MAX_LABEL = 80;

const RESTORE_ERRORS: Record<string, string> = {
  "emulation-backup/emulator-running": "emulation_backup_close_emulator",
  "emulation-backup/not-on-this-pc": "emulation_backup_not_on_this_pc",
  "emulation-backup/damaged": "emulation_backup_damaged",
};

const restoreErrorKey = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  const code = Object.keys(RESTORE_ERRORS).find((c) => message.includes(c));
  return code ? RESTORE_ERRORS[code] : "emulation_backup_restore_failed";
};

const nameOf = (backup: EmulationBackup) => backup.label || backup.title;

/** Backups of one emulator's saves, and the action that adds one. */
export function useEmulationBackups(platforms: EmulationSavePlatform[]) {
  const { t } = useTranslation("settings");
  const { showSuccessToast, showErrorToast } = useToast();
  const [backups, setBackups] = useState<EmulationBackup[]>([]);
  const [backingUp, setBackingUp] = useState<string | null>(null);
  const platformKey = platforms.join();

  const reload = useCallback(async () => {
    try {
      const lists = await Promise.all(
        (platformKey.split(",") as EmulationSavePlatform[]).map((platform) =>
          window.electron.listEmulationBackups(platform)
        )
      );
      setBackups(
        lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
    } catch (error) {
      logger.error("Failed to list emulator save backups", error);
    }
  }, [platformKey]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const backUp = async (
    platform: EmulationSavePlatform,
    source: string,
    title: string
  ) => {
    setBackingUp(source);
    try {
      await window.electron.createEmulationBackup(platform, source, title);
      showSuccessToast(t("emulation_backup_created", { name: title }));
    } catch (error) {
      logger.error("Failed to back up an emulator save", error);
      showErrorToast(t("emulation_backup_failed"));
    } finally {
      setBackingUp(null);
      void reload();
    }
  };

  return { backups, reload, backUp, backingUp };
}

interface EmulationBackupsProps {
  backups: EmulationBackup[];
  /** Memory cards are backed up whole, so a restore changes every save on them. */
  wholeCard?: boolean;
  onChange: () => void;
  onRestored: (source: string) => void;
}

export function EmulationBackups({
  backups,
  wholeCard = false,
  onChange,
  onRestored,
}: Readonly<EmulationBackupsProps>) {
  const { t } = useTranslation("settings");
  const { formatDateTime } = useDate();
  const { showSuccessToast, showErrorToast } = useToast();
  const [toRestore, setToRestore] = useState<EmulationBackup | null>(null);
  const [toDelete, setToDelete] = useState<EmulationBackup | null>(null);
  const [toRename, setToRename] = useState<EmulationBackup | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  if (backups.length === 0) return null;

  const handleRestore = async () => {
    if (!toRestore) return;
    setBusy(true);
    try {
      const { platform, file } = toRestore;
      const source = await window.electron.restoreEmulationBackup(
        platform,
        file
      );
      showSuccessToast(
        t("emulation_backup_restored", { name: nameOf(toRestore) })
      );
      onRestored(source);
    } catch (error) {
      logger.error("Failed to restore an emulator save", error);
      showErrorToast(t(restoreErrorKey(error)));
    } finally {
      setBusy(false);
      setToRestore(null);
      onChange();
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      await window.electron.deleteEmulationBackup(
        toDelete.platform,
        toDelete.file
      );
    } catch (error) {
      logger.error("Failed to delete an emulator save backup", error);
      showErrorToast(t("emulation_backup_delete_failed"));
    } finally {
      setBusy(false);
      setToDelete(null);
      onChange();
    }
  };

  const handleRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!toRename) return;
    setBusy(true);
    try {
      await window.electron.renameEmulationBackup(
        toRename.platform,
        toRename.file,
        label
      );
      setToRename(null);
    } catch (error) {
      logger.error("Failed to rename an emulator save backup", error);
      showErrorToast(t("emulation_backup_rename_failed"));
    } finally {
      setBusy(false);
      onChange();
    }
  };

  return (
    <div className="emulator-detail__backups">
      <h4>{t("emulation_backups_title")}</h4>
      <ul className="emulator-detail__backup-list">
        {backups.map((backup) => {
          const name = nameOf(backup);
          return (
            <li
              key={`${backup.platform}/${backup.file}`}
              className="emulator-detail__memcard-card"
            >
              <div className="emulator-detail__memcard-info">
                <span className="emulator-detail__memcard-title" title={name}>
                  {name}
                </span>
                <span className="emulator-detail__backup-meta">
                  {backup.label && <span>{backup.title}</span>}
                  <span>{formatDateTime(backup.createdAt)}</span>
                  <span>{formatBytes(backup.sizeBytes)}</span>
                  {backup.beforeRestore && (
                    <span>{t("emulation_backup_before_restore")}</span>
                  )}
                </span>
              </div>
              <button
                type="button"
                className="emulator-detail__memcard-backup-all"
                onClick={() => setToRestore(backup)}
                aria-label={t("emulation_backup_restore_name", { name })}
              >
                <HistoryIcon size={14} />
                {t("emulation_backup_restore")}
              </button>
              <button
                type="button"
                className="emulator-detail__memcard-menu"
                onClick={() => {
                  setLabel(backup.label);
                  setToRename(backup);
                }}
                aria-label={t("emulation_backup_rename_name", { name })}
                title={t("emulation_backup_rename")}
              >
                <PencilIcon size={16} />
              </button>
              <button
                type="button"
                className="emulator-detail__remove"
                onClick={() => setToDelete(backup)}
                aria-label={t("emulation_backup_delete_name", { name })}
                title={t("emulation_backup_delete")}
              >
                <TrashIcon size={16} />
              </button>
            </li>
          );
        })}
      </ul>

      <ConfirmationModal
        visible={toRestore !== null}
        title={t("emulation_backup_restore_title")}
        descriptionText={t(
          wholeCard
            ? "emulation_backup_restore_card_description"
            : "emulation_backup_restore_description",
          {
            title: toRestore?.title ?? "",
            date: toRestore ? formatDateTime(toRestore.createdAt) : "",
          }
        )}
        confirmButtonLabel={t("emulation_backup_restore")}
        cancelButtonLabel={t("cancel_remove")}
        buttonsIsDisabled={busy}
        onConfirm={handleRestore}
        onClose={() => setToRestore(null)}
      />

      <ConfirmationModal
        visible={toDelete !== null}
        title={t("emulation_backup_delete_title")}
        descriptionText={t("emulation_backup_delete_description", {
          name: toDelete ? nameOf(toDelete) : "",
        })}
        confirmButtonLabel={t("emulation_backup_delete")}
        confirmButtonTheme="danger"
        cancelButtonLabel={t("cancel_remove")}
        buttonsIsDisabled={busy}
        onConfirm={handleDelete}
        onClose={() => setToDelete(null)}
      />

      <Modal
        visible={toRename !== null}
        title={t("emulation_backup_rename")}
        onClose={() => setToRename(null)}
      >
        <form className="emulator-detail__backup-form" onSubmit={handleRename}>
          <TextField
            label={t("emulation_backup_label")}
            placeholder={toRename?.title}
            value={label}
            maxLength={MAX_LABEL}
            onChange={(event) => setLabel(event.target.value)}
          />
          <Button type="submit" disabled={busy}>
            {t("save_changes")}
          </Button>
        </form>
      </Modal>
    </div>
  );
}
