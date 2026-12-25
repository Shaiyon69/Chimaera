import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@renderer/components";
import { RadioField } from "@renderer/components/radio-field/radio-field";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { SERVER_LEVELS, type ServerLevel } from "./messapp/push-core";
import { fetchServerLevel, saveServerLevel } from "./messapp/servers";
import type { ChatServer } from "./messapp/servers-core";

interface ServerNotificationsProps {
  userId: string;
  server: ChatServer;
}

/** Which of the server's messages notify me. Counts on all my devices. */
export function ServerNotifications({
  userId,
  server,
}: Readonly<ServerNotificationsProps>) {
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const [level, setLevel] = useState<ServerLevel | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLevel(await fetchServerLevel(userId, server.id));
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load a server's notification level", err);
      setFailed(true);
    }
  }, [userId, server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = async (next: ServerLevel) => {
    if (busy) return;
    const before = level;
    setLevel(next);
    setBusy(true);
    try {
      await saveServerLevel(userId, server.id, next);
    } catch (err) {
      logger.error("Failed to save a server's notification level", err);
      setLevel(before);
      showErrorToast(t("action_failed"));
    }
    setBusy(false);
  };

  if (failed) {
    return (
      <div className="friends__retry" role="alert">
        <p className="friends__error">{t("notifications_failed")}</p>
        <Button theme="outline" onClick={() => void load()}>
          {t("retry")}
        </Button>
      </div>
    );
  }
  if (!level) {
    return <SkeletonRows label={t("loading_notifications")} count={3} />;
  }
  return (
    <fieldset className="friends__levels" aria-label={t("notifications")}>
      {SERVER_LEVELS.map((option) => (
        <RadioField
          key={option}
          name="server-level"
          label={t(`level_${option}`)}
          checked={level === option}
          onChange={() => void choose(option)}
        />
      ))}
    </fieldset>
  );
}
