import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { logger } from "@renderer/logger";
import { fetchModerationLog, type ModerationEntry } from "./messapp/servers";
import type { ChatServer } from "./messapp/servers-core";

const whenOf = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** What moderators did, newest first. For moderators and up. */
export function ServerLog({ server }: Readonly<{ server: ChatServer }>) {
  const { t } = useTranslation("messapp");
  const [entries, setEntries] = useState<ModerationEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      setEntries(await fetchModerationLog(server.id));
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load the moderation log", err);
      setFailed(true);
    }
  }, [server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const textOf = (entry: ModerationEntry) => {
    const { action, metadata } = entry;
    return t(
      action === "role_change"
        ? `log_made_${metadata.to ?? "member"}`
        : `log_${action}`,
      {
        actor: entry.actor_username ?? t("unknown_person"),
        target: entry.target_username ?? t("unknown_person"),
        time: metadata.until && whenOf(metadata.until),
      }
    );
  };

  return (
    <>
      {failed && (
        <div className="friends__retry" role="alert">
          <p className="friends__error">{t("moderation_log_failed")}</p>
          <Button theme="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {!entries && !failed && (
        <SkeletonRows label={t("loading_moderation_log")} count={3} />
      )}
      {entries?.length === 0 && (
        <p className="friends__empty">{t("no_moderation_log")}</p>
      )}
      {entries && entries.length > 0 && (
        <ul className="friends__group">
          {entries.map((entry) => (
            <li key={entry.id} className="friends__row friends__log-entry">
              <span>{textOf(entry)}</span>
              {entry.reason && (
                <span className="friends__status">{entry.reason}</span>
              )}
              <time className="friends__status" dateTime={entry.created_at}>
                {whenOf(entry.created_at)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
