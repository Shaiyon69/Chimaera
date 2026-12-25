import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PencilIcon, PlusIcon } from "@primer/octicons-react";

import { Button, ConfirmationModal, TextField } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";
import { Checklist } from "./friend-picker";
import { shownName } from "./messapp/profile-merge";
import {
  deleteServerRole,
  fetchServerMembers,
  fetchServerRoles,
  saveServerRole,
  type ServerMember,
  type ServerRole,
} from "./messapp/servers";
import {
  nextPosition,
  serverErrorKey,
  type ChatServer,
} from "./messapp/servers-core";
import { EditForm, MAX_NAME } from "./server-edit-modals";

interface RoleModalProps {
  role: ServerRole;
  isNew: boolean;
  people: ServerMember[];
  onSave: (role: ServerRole) => Promise<void>;
  onClose: () => void;
  onDelete: () => void;
}

function RoleModal({
  role,
  isNew,
  people,
  onSave,
  onClose,
  onDelete,
}: Readonly<RoleModalProps>) {
  const { t } = useTranslation("messapp");
  const [name, setName] = useState(role.name);
  const [members, setMembers] = useState(role.members);
  return (
    <EditForm
      title={t(isNew ? "new_role" : "edit_role")}
      canSave={name.trim() !== ""}
      onSave={() => onSave({ ...role, name: name.trim(), members })}
      onClose={onClose}
      remove={
        isNew ? undefined : { label: t("delete_role"), onClick: onDelete }
      }
    >
      {(busy) => (
        <>
          <TextField
            label={t("role_name")}
            maxLength={MAX_NAME}
            value={name}
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
          <Checklist
            label={t("members")}
            showLabel
            options={people.map(({ profile }) => ({
              id: profile.id,
              label: shownName(profile) || t("unknown_person"),
            }))}
            selected={members}
            disabled={busy}
            onChange={setMembers}
          />
        </>
      )}
    </EditForm>
  );
}

/** The server's own roles, which decide who sees private channels. For owners and admins. */
export function ServerRoles({ server }: Readonly<{ server: ChatServer }>) {
  const { t } = useTranslation("messapp");
  const { showErrorToast } = useToast();
  const [loaded, setLoaded] = useState<{
    roles: ServerRole[];
    people: ServerMember[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{
    role: ServerRole;
    isNew: boolean;
  } | null>(null);
  const [deleting, setDeleting] = useState<ServerRole | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [roles, people] = await Promise.all([
        fetchServerRoles(server.id),
        fetchServerMembers(server.id),
      ]);
      setLoaded({ roles, people });
      setFailed(false);
    } catch (err) {
      logger.error("Failed to load server roles", err);
      setFailed(true);
    }
  }, [server.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    try {
      await deleteServerRole(deleting.id);
    } catch (err) {
      logger.error("Failed to delete a server role", err);
      showErrorToast(t(serverErrorKey(err) ?? "action_failed"));
    }
    setDeleting(null);
    await load();
    setBusy(false);
  };

  return (
    <>
      {failed && (
        <div className="friends__retry" role="alert">
          <p className="friends__error">{t("roles_failed")}</p>
          <Button theme="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {!loaded && !failed && (
        <SkeletonRows label={t("loading_roles")} count={2} />
      )}
      {loaded && (
        <button
          type="button"
          className="friends__new-group"
          onClick={() =>
            setEditing({
              isNew: true,
              role: {
                id: crypto.randomUUID(),
                name: "",
                position: nextPosition(loaded.roles),
                members: [],
              },
            })
          }
        >
          <PlusIcon size={14} />
          {t("new_role")}
        </button>
      )}
      {loaded?.roles.length === 0 && (
        <p className="friends__empty">{t("no_roles")}</p>
      )}
      {loaded && loaded.roles.length > 0 && (
        <ul className="friends__group">
          {loaded.roles.map((role) => (
            <li key={role.id} className="friends__row">
              <button
                type="button"
                className="friends__select"
                aria-label={t("edit_named", { name: role.name })}
                onClick={() => setEditing({ role, isNew: false })}
              >
                <span className="friends__channel-name">{role.name}</span>
                <span className="friends__status">
                  {t("member_count", { count: role.members.length })}
                </span>
                <PencilIcon size={14} className="friends__edit-mark" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && loaded && (
        <RoleModal
          {...editing}
          people={loaded.people}
          onSave={async (role) => {
            await saveServerRole(server.id, role, editing.isNew);
            await load();
          }}
          onClose={() => setEditing(null)}
          onDelete={() => {
            setDeleting(editing.role);
            setEditing(null);
          }}
        />
      )}
      <ConfirmationModal
        visible={deleting !== null}
        title={t("delete_role")}
        descriptionText={t("delete_role_confirm", { name: deleting?.name })}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("delete_role")}
        confirmButtonTheme="danger"
        buttonsIsDisabled={busy}
      />
    </>
  );
}
