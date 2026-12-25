import { useState } from "react";
import { useTranslation } from "react-i18next";
import { HashIcon, PencilIcon, PlusIcon } from "@primer/octicons-react";
import { Volume2 } from "lucide-react";

import { ConfirmationModal } from "@renderer/components";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import {
  createCategory,
  createChannel,
  deleteCategory,
  deleteChannel,
  renameCategory,
  setCategoryAccess,
  setChannelAccess,
  updateChannel,
} from "./messapp/servers";
import {
  channelSections,
  isPrivate,
  nextPosition,
  serverErrorKey,
  type ChatServer,
  type ServerCategory,
  type ServerChannel,
} from "./messapp/servers-core";
import { PrivateMark, type AccessChoice } from "./server-access";
import {
  CategoryModal,
  ChannelModal,
  type ChannelDraft,
} from "./server-edit-modals";

type Editing =
  | { kind: "channel"; channel: ServerChannel | null }
  | { kind: "category"; category: ServerCategory };

const allowedOf = ({ mode, allowed }: AccessChoice) =>
  mode === "chosen" ? allowed : null;

const setAccess = (channelId: string, access: AccessChoice) =>
  setChannelAccess(
    channelId,
    access.mode === "category" ? undefined : allowedOf(access)
  );

interface ServerChannelsProps {
  server: ChatServer;
  channels: ServerChannel[];
  onChanged: () => Promise<unknown>;
}

/** The server's categories and channels to add, rename, move or delete. For owners and admins. */
export function ServerChannels({
  server,
  channels,
  onChanged,
}: Readonly<ServerChannelsProps>) {
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<{
    kind: Editing["kind"];
    id: string;
    name: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const saveChannel = async (
    channel: ServerChannel | null,
    draft: ChannelDraft
  ) => {
    try {
      const categoryId =
        draft.categoryId ??
        // Also the one a failed try left behind.
        server.categories.find((c) => c.name === draft.newCategory)?.id ??
        (await createCategory(
          server.id,
          draft.newCategory,
          nextPosition(server.categories)
        ));
      const fields = {
        name: draft.name,
        topic: draft.topic,
        category_id: categoryId,
      };
      const position = nextPosition(
        channels.filter((c) => c.category.id === categoryId)
      );
      if (!channel) {
        const id = await createChannel({
          ...fields,
          type: draft.type,
          position,
        });
        try {
          if (draft.access) await setAccess(id, draft.access);
        } catch (err) {
          // Better no channel than one meant to be private that everyone sees.
          try {
            await deleteChannel(id);
          } catch (cleanupErr) {
            logger.error("Failed to delete a half-made channel", cleanupErr);
            // Closes the dialog: saving again would make a second channel.
            showErrorToast(t("channel_left_open", { name: draft.name }));
            return;
          }
          throw err;
        }
        return;
      }
      // Its own access goes first and its category's last, so a move never shows the channel
      // to people of the wrong category on the way.
      const { access } = draft;
      if (access && access.mode !== "category") {
        await setAccess(channel.id, access);
      }
      if (channel.category.id === categoryId) {
        await updateChannel(channel.id, fields);
      } else await updateChannel(channel.id, { ...fields, position });
      if (access?.mode === "category") await setAccess(channel.id, access);
    } finally {
      await onChanged();
    }
  };

  const saveCategory = async (
    category: ServerCategory,
    name: string,
    access: AccessChoice | null
  ) => {
    try {
      await renameCategory(category.id, name);
      if (access) await setCategoryAccess(category.id, allowedOf(access));
    } finally {
      await onChanged();
    }
  };

  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      await (deleting.kind === "channel" ? deleteChannel : deleteCategory)(
        deleting.id
      );
    } catch (err) {
      logger.error("Failed to delete a channel or category", err);
      showErrorToast(t(serverErrorKey(err) ?? "action_failed"));
    }
    setDeleting(null);
    await onChanged();
    setBusy(false);
  };

  const askDelete = (
    kind: Editing["kind"],
    { id, name }: { id: string; name: string }
  ) => {
    setEditing(null);
    setDeleting({ kind, id, name });
  };

  const editRow = (name: string, icon: React.ReactNode, edit: Editing) => (
    <button
      type="button"
      className="friends__select"
      aria-label={t("edit_named", { name })}
      onClick={() => setEditing(edit)}
    >
      {icon}
      <span className="friends__channel-name">{name}</span>
      <PencilIcon size={14} className="friends__edit-mark" />
    </button>
  );

  const deletesChannel = deleting?.kind === "channel";
  return (
    <>
      <button
        type="button"
        className="friends__new-group"
        onClick={() => setEditing({ kind: "channel", channel: null })}
      >
        <PlusIcon size={14} />
        {t("new_channel")}
      </button>
      {channelSections(channels, server.id, server.categories).map(
        ({ channels: inside, ...category }) => (
          <section key={category.id} aria-label={category.name}>
            <h4 className="friends__category friends__category--edit">
              {editRow(
                category.name,
                isPrivate(category.access) && <PrivateMark />,
                { kind: "category", category }
              )}
            </h4>
            <ul className="friends__group">
              {inside.map((channel) => (
                <li key={channel.id} className="friends__row">
                  {editRow(
                    channel.name,
                    isPrivate(channel.access ?? category.access) ? (
                      <PrivateMark />
                    ) : channel.type === "voice" ? (
                      <Volume2 size={16} />
                    ) : (
                      <HashIcon size={16} />
                    ),
                    {
                      kind: "channel",
                      channel,
                    }
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      {editing?.kind === "channel" && (
        <ChannelModal
          serverId={server.id}
          channel={editing.channel}
          categories={server.categories}
          onSave={(draft) => saveChannel(editing.channel, draft)}
          onClose={() => setEditing(null)}
          onDelete={() =>
            editing.channel && askDelete("channel", editing.channel)
          }
        />
      )}
      {editing?.kind === "category" && (
        <CategoryModal
          serverId={server.id}
          category={editing.category}
          onSave={(name, access) =>
            saveCategory(editing.category, name, access)
          }
          onClose={() => setEditing(null)}
          onDelete={() => askDelete("category", editing.category)}
        />
      )}
      <ConfirmationModal
        visible={deleting !== null}
        title={t(deletesChannel ? "delete_channel" : "delete_category")}
        descriptionText={t(
          deletesChannel ? "delete_channel_confirm" : "delete_category_confirm",
          { name: deleting?.name }
        )}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t(
          deletesChannel ? "delete_channel" : "delete_category"
        )}
        confirmButtonTheme="danger"
        buttonsIsDisabled={busy}
      />
    </>
  );
}
