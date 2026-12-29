import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { searchProfiles, type MessappProfile } from "./messapp/api";
import { isNetworkError } from "./messapp/errors";

interface AddFriendModalProps {
  visible: boolean;
  userId: string;
  /** What went wrong with a row's own button. */
  actionError: string | null;
  /** A found person with the button that fits: add, accept or already sent. */
  renderPerson: (profile: MessappProfile) => ReactNode;
  onClose: () => void;
}

export function AddFriendModal({
  visible,
  userId,
  actionError,
  renderPerson,
  onClose,
}: Readonly<AddFriendModalProps>) {
  const { t } = useTranslation("messapp");
  const [name, setName] = useState("");
  // Null until a search has finished.
  const [found, setFound] = useState<MessappProfile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const error = searchError ?? actionError;

  const close = () => {
    setName("");
    setFound(null);
    setSearchError(null);
    onClose();
  };

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !name.trim()) return;

    setBusy(true);
    setSearchError(null);
    try {
      const people = await searchProfiles(name.trim());
      setFound(people.filter((person) => person.id !== userId));
    } catch (err) {
      logger.error("Failed to search for people", err);
      setSearchError(
        t(isNetworkError(err) ? "network_error" : "action_failed")
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} title={t("add_a_friend")} onClose={close}>
      <form className="friends__group-form" onSubmit={search}>
        <TextField
          label={t("username")}
          hint={t("add_friend_hint")}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={name}
          readOnly={busy}
          onChange={(event) => {
            setName(event.target.value);
            setFound(null);
          }}
        />
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        {found?.length === 0 && (
          <p className="friends__empty" role="status">
            {t("no_results")}
          </p>
        )}
        {found && found.length > 0 && (
          <ul className="friends__group">{found.map(renderPerson)}</ul>
        )}
        <Button type="submit" disabled={busy || !name.trim()}>
          {t("search_people")}
        </Button>
      </form>
    </Modal>
  );
}
