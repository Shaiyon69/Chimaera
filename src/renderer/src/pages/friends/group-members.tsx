import { useState } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "@primer/octicons-react";

import { Button, ConfirmationModal } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { logger } from "@renderer/logger";
import { FriendPicker, findNotReady, groupErrorText } from "./friend-picker";
import type { ChatGroup, MessappProfile } from "./messapp/api";
import { chatToken } from "./messapp/e2ee-chat";
import { shownName } from "./messapp/profile-merge";
import { PersonAvatar } from "./person-avatar";
import { PersonName } from "./person-name";

interface GroupMembersProps {
  userId: string;
  group: ChatGroup;
  friends: MessappProfile[];
  onChanged: () => Promise<void>;
}

/** Everyone in the group; admins can also add and remove people here. */
export function GroupMembers({
  userId,
  group,
  friends,
  onChanged,
}: Readonly<GroupMembersProps>) {
  const { t } = useTranslation("messapp");
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [removing, setRemoving] = useState<MessappProfile | null>(null);
  const [busy, setBusy] = useState(false);
  // People being added, until the new list arrives.
  const [incoming, setIncoming] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = group.members.some(
    (m) => m.profile.id === userId && m.role === "admin"
  );
  const memberIds = new Set(group.members.map((m) => m.profile.id));
  const addable = friends.filter((f) => !memberIds.has(f.id));

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (err) {
      logger.error("Failed to change group members", err);
      setError(t(groupErrorText(err)));
    } finally {
      setBusy(false);
      setIncoming(0);
    }
  };

  const add = () =>
    run(async () => {
      const blocker = await findNotReady(
        addable.filter((f) => selected.includes(f.id))
      );
      if (blocker) {
        setError(t("group_error_not_ready", { name: shownName(blocker) }));
        return;
      }
      setIncoming(selected.length);
      await window.electron.chatGroupAdd(await chatToken(), group.id, selected);
      setSelected([]);
      setAdding(false);
    });

  const remove = (member: MessappProfile) =>
    run(async () =>
      window.electron.chatGroupRemove(await chatToken(), group.id, member.id)
    );

  return (
    <aside className="friends__members" aria-label={t("members")}>
      <ul className="friends__group">
        {group.members.map(({ profile, role }) => (
          <li key={profile.id} className="friends__row">
            <PersonAvatar profile={profile} />
            <span className="friends__person">
              <PersonName
                id={profile.id}
                name={profile.id === userId ? t("you") : shownName(profile)}
                isFriend={friends.some((f) => f.id === profile.id)}
              />
              {role === "admin" && (
                <span className="friends__status">{t("admin")}</span>
              )}
            </span>
            {isAdmin && profile.id !== userId && (
              <button
                type="button"
                className="friends__tool"
                disabled={busy}
                title={t("remove")}
                aria-label={t("remove_member_named", {
                  name: shownName(profile),
                })}
                onClick={() => setRemoving(profile)}
              >
                <XIcon size={16} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {(incoming > 0 || group.members.length === 0) && (
        <SkeletonRows label={t("loading_members")} count={incoming || 3} />
      )}

      {error && (
        <p className="friends__error" role="alert">
          {error}
        </p>
      )}

      {isAdmin && !adding && (
        <Button theme="outline" disabled={busy} onClick={() => setAdding(true)}>
          {t("add_people")}
        </Button>
      )}
      {isAdmin && adding && (
        <>
          <FriendPicker
            friends={addable}
            selected={selected}
            disabled={busy}
            onChange={setSelected}
          />
          <div className="friends__members-actions">
            <Button
              theme="outline"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                setSelected([]);
                setError(null);
              }}
            >
              {t("cancel")}
            </Button>
            <Button
              disabled={busy || selected.length === 0}
              onClick={() => void add()}
            >
              {t("add_friend")}
            </Button>
          </div>
        </>
      )}

      <ConfirmationModal
        visible={removing !== null}
        title={t("remove_member_title")}
        descriptionText={t("remove_member_confirm", {
          name: removing ? shownName(removing) : "",
        })}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) void remove(removing);
          setRemoving(null);
        }}
        cancelButtonLabel={t("cancel")}
        confirmButtonLabel={t("remove")}
        confirmButtonTheme="danger"
      />
    </aside>
  );
}
