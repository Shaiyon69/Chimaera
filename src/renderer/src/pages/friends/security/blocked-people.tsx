import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BlockedIcon } from "@primer/octicons-react";

import { Button } from "@renderer/components";
import { logger } from "@renderer/logger";

import {
  fetchBlockedPeople,
  unblockUser,
  type MessappProfile,
} from "../messapp/api";
import { isNetworkError } from "../messapp/errors";
import { shownName } from "../messapp/profile-merge";
import { useMessappUserId } from "../messapp/use-messapp";
import "./security.scss";

/** Settings > Profile & data: the people you blocked, each with a way back. */
export function BlockedPeople() {
  const { t } = useTranslation("messapp");
  const userId = useMessappUserId();
  const [people, setPeople] = useState<MessappProfile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return setPeople(null);
    try {
      setPeople(await fetchBlockedPeople(userId));
      setError(null);
    } catch (err) {
      logger.error("Failed to load blocked people", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    }
  }, [userId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!userId) return null;

  const unblock = async (id: string) => {
    setBusy(true);
    try {
      await unblockUser(userId, id);
      await load();
    } catch (err) {
      logger.error("Failed to unblock", err);
      setError(t(isNetworkError(err) ? "network_error" : "action_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="settings-context-panel__group chat-security">
      <h3>{t("blocked_people")}</h3>
      {people?.length === 0 && (
        <p className="chat-security__text">{t("blocked_none")}</p>
      )}
      {people && people.length > 0 && (
        <ul className="chat-security__devices">
          {people.map((person) => {
            const name = shownName(person) || t("unknown_person");
            return (
              <li key={person.id}>
                <BlockedIcon size={20} />
                <div className="chat-security__device">
                  <span className="chat-security__device-name">{name}</span>
                </div>
                <Button
                  theme="outline"
                  disabled={busy}
                  aria-label={t("unblock_named", { name })}
                  onClick={() => void unblock(person.id)}
                >
                  {t("unblock")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p className="chat-security__text" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
