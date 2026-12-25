import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, Modal, SelectField, TextField } from "@renderer/components";
import { logger } from "@renderer/logger";
import { IMAGE_TYPES } from "./messapp/attachment-blob";
import {
  serverErrorKey,
  type ChatServer,
  type ServerCategory,
  type ServerChannel,
} from "./messapp/servers-core";
import { PersonAvatar } from "./person-avatar";
import { AccessField, accessChoice, type AccessChoice } from "./server-access";

export const MAX_NAME = 100;
const MAX_TOPIC = 1024;
const NEW_CATEGORY = "new";

interface EditFormProps {
  title: string;
  /** The button's text; "Save" when missing. */
  action?: string;
  canSave: boolean;
  onSave: () => Promise<void>;
  onClose: () => void;
  remove?: { label: string; onClick: () => void };
  children: (busy: boolean) => React.ReactNode;
}

/** The dialog around the fields: saves, keeps itself open on a refusal, and offers the delete. */
export function EditForm({
  title,
  action,
  canSave,
  onSave,
  onClose,
  remove,
  children,
}: Readonly<EditFormProps>) {
  const { t } = useTranslation("messapp");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    setError(null);
    try {
      await onSave();
      onClose();
    } catch (err) {
      logger.error("Failed to change a server", err);
      setError(t(serverErrorKey(err) ?? "action_failed"));
      setBusy(false);
    }
  };

  return (
    <Modal visible title={title} onClose={() => !busy && onClose()}>
      <form className="friends__group-form" onSubmit={submit}>
        {children(busy)}
        {error && (
          <p className="friends__error" role="alert">
            {error}
          </p>
        )}
        <div className="friends__members-actions">
          {remove && (
            <Button theme="danger" disabled={busy} onClick={remove.onClick}>
              {remove.label}
            </Button>
          )}
          <Button type="submit" disabled={busy || !canSave}>
            {action ?? t("save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface EditServerModalProps {
  server: ChatServer;
  /** `picture` is null to remove it, and undefined when it was left alone. */
  onSave: (name: string, picture: File | null | undefined) => Promise<void>;
  onClose: () => void;
}

/** Changes a server's name and picture. */
export function EditServerModal({
  server,
  onSave,
  onClose,
}: Readonly<EditServerModalProps>) {
  const { t } = useTranslation("messapp");
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(server.name);
  const [picture, setPicture] = useState<File | null>();
  const [preview, setPreview] = useState<string | null>(null);
  const name = value.trim();

  useEffect(() => {
    if (!picture) return setPreview(null);
    const url = URL.createObjectURL(picture);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  const shown = picture === undefined ? server.iconUrl : preview;
  return (
    <EditForm
      title={t("edit_server")}
      canSave={name !== "" && (name !== server.name || picture !== undefined)}
      onSave={() => onSave(name, picture)}
      onClose={onClose}
    >
      {(busy) => (
        <>
          <div className="friends__server-picture">
            <PersonAvatar
              large
              profile={{
                id: server.id,
                username: name || server.name,
                unique_tag: null,
                public_key: null,
                avatar_url: shown,
              }}
            />
            <input
              ref={inputRef}
              type="file"
              accept={IMAGE_TYPES.join(",")}
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) setPicture(file);
                // Lets the same file be picked again.
                event.target.value = "";
              }}
            />
            <Button
              theme="outline"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              {t(shown ? "change_picture" : "add_picture")}
            </Button>
            {shown && (
              <Button
                theme="outline"
                disabled={busy}
                onClick={() => setPicture(server.iconUrl ? null : undefined)}
              >
                {t("remove_picture")}
              </Button>
            )}
          </div>
          <TextField
            label={t("server_name")}
            maxLength={MAX_NAME}
            value={value}
            disabled={busy}
            onChange={(event) => setValue(event.target.value)}
          />
        </>
      )}
    </EditForm>
  );
}

interface CategoryModalProps {
  serverId: string;
  category: ServerCategory;
  /** `access` is null when it was left alone. */
  onSave: (name: string, access: AccessChoice | null) => Promise<void>;
  onClose: () => void;
  onDelete: () => void;
}

export function CategoryModal({
  serverId,
  category,
  onSave,
  onClose,
  onDelete,
}: Readonly<CategoryModalProps>) {
  const { t } = useTranslation("messapp");
  const [name, setName] = useState(category.name);
  const [access, setAccess] = useState<AccessChoice | null>(null);
  return (
    <EditForm
      title={t("edit_category")}
      canSave={name.trim() !== ""}
      onSave={() => onSave(name.trim(), access)}
      onClose={onClose}
      remove={{ label: t("delete_category"), onClick: onDelete }}
    >
      {(busy) => (
        <>
          <TextField
            label={t("category_name")}
            maxLength={MAX_NAME}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          <AccessField
            serverId={serverId}
            inCategory={false}
            value={access ?? accessChoice(category.access)}
            disabled={busy}
            onChange={setAccess}
          />
        </>
      )}
    </EditForm>
  );
}

export interface ChannelDraft {
  type: ServerChannel["type"];
  name: string;
  topic: string | null;
  /** Null: make `newCategory` first. */
  categoryId: string | null;
  newCategory: string;
  /** Null when it was left alone. */
  access: AccessChoice | null;
}

interface ChannelModalProps {
  serverId: string;
  /** Null makes a new one. */
  channel: ServerChannel | null;
  categories: ServerCategory[];
  onSave: (draft: ChannelDraft) => Promise<void>;
  onClose: () => void;
  onDelete: () => void;
}

export function ChannelModal({
  serverId,
  channel,
  categories,
  onSave,
  onClose,
  onDelete,
}: Readonly<ChannelModalProps>) {
  const { t } = useTranslation("messapp");
  const [type, setType] = useState(channel?.type ?? "text");
  const [name, setName] = useState(channel?.name ?? "");
  const [topic, setTopic] = useState(channel?.topic ?? "");
  const [category, setCategory] = useState(
    channel?.category.id ?? categories[0]?.id ?? NEW_CATEGORY
  );
  const [newCategory, setNewCategory] = useState("");
  const [access, setAccess] = useState<AccessChoice | null>(null);
  const makesCategory = category === NEW_CATEGORY;

  return (
    <EditForm
      title={t(channel ? "edit_channel" : "new_channel")}
      canSave={
        name.trim() !== "" && (!makesCategory || newCategory.trim() !== "")
      }
      onSave={() =>
        onSave({
          type,
          name: name.trim(),
          topic: topic.trim() || null,
          categoryId: makesCategory ? null : category,
          newCategory: newCategory.trim(),
          access,
        })
      }
      onClose={onClose}
      remove={
        channel ? { label: t("delete_channel"), onClick: onDelete } : undefined
      }
    >
      {(busy) => (
        <>
          {!channel && (
            <SelectField
              label={t("channel_type")}
              value={type}
              disabled={busy}
              onChange={(event) =>
                setType(event.target.value === "voice" ? "voice" : "text")
              }
              options={(["text", "voice"] as const).map((value) => ({
                key: value,
                value,
                label: t(`channel_type_${value}`),
              }))}
            />
          )}
          <TextField
            label={t("channel_name")}
            maxLength={MAX_NAME}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          {type === "text" && (
            <TextField
              label={t("channel_topic")}
              maxLength={MAX_TOPIC}
              value={topic}
              disabled={busy}
              onChange={(event) => setTopic(event.target.value)}
            />
          )}
          <SelectField
            label={t("category")}
            value={category}
            disabled={busy}
            onChange={(event) => setCategory(event.target.value)}
            options={[
              ...categories.map(({ id, name }) => ({
                key: id,
                value: id,
                label: name,
              })),
              {
                key: NEW_CATEGORY,
                value: NEW_CATEGORY,
                label: t("new_category"),
              },
            ]}
          />
          {makesCategory && (
            <TextField
              label={t("category_name")}
              maxLength={MAX_NAME}
              value={newCategory}
              disabled={busy}
              onChange={(event) => setNewCategory(event.target.value)}
            />
          )}
          <AccessField
            serverId={serverId}
            inCategory
            value={access ?? accessChoice(channel?.access ?? null)}
            disabled={busy}
            onChange={setAccess}
          />
        </>
      )}
    </EditForm>
  );
}
