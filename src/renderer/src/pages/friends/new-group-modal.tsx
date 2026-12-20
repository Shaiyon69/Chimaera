import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { FriendPicker, findNotReady, groupErrorText } from "./friend-picker";
import type { MessappProfile } from "./messapp/api";
import { chatToken } from "./messapp/e2ee-chat";
import { shownName } from "./messapp/profile-merge";

interface NewGroupModalProps {
  visible: boolean;
  friends: MessappProfile[];
  onClose: () => void;
  onCreated: (groupId: string) => Promise<void>;
}

export function NewGroupModal({
  visible,
  friends,
  onClose,
  onCreated,
}: Readonly<NewGroupModalProps>) {
  const { t } = useTranslation("messapp");
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    if (busy) return;
    setName("");
    setSelected([]);
    setError(null);
    onClose();
  };

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || selected.length === 0) return;

    setBusy(true);
    setError(null);
    try {
      const blocker = await findNotReady(
        friends.filter((f) => selected.includes(f.id))
      );
      if (blocker) {
        setError(t("group_error_not_ready", { name: shownName(blocker) }));
        return;
      }
      const id = await window.electron.chatGroupCreate(
        await chatToken(),
        name.trim(),
        selected
      );
      await onCreated(id);
      setName("");
      setSelected([]);
      onClose();
    } catch (err) {
      logger.error("Failed to create group", err);
      setError(t(groupErrorText(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} title={t("new_group")} onClose={close}>
      <form className="friends__group-form" onSubmit={create}>
        <TextField
          label={t("group_name")}
          placeholder={t("group_name_placeholder")}
          maxLength={100}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <FriendPicker
          friends={friends}
          selected={selected}
          disabled={busy}
          onChange={setSelected}
        />
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || selected.length === 0}>
          {t(busy ? "creating_group" : "create_group")}
        </Button>
      </form>
    </Modal>
  );
}
