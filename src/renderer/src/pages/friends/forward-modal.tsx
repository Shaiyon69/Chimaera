import { useTranslation } from "react-i18next";

import { Modal } from "@renderer/components";
import type { ChatGroup, FriendRow } from "./messapp/api";
import type { LinkPreview } from "./messapp/e2ee-lines";
import { groupInitials, groupTitle } from "./messapp/groups-core";
import { shownName } from "./messapp/profile-merge";
import { PersonAvatar } from "./person-avatar";

/** What goes into the other chat's composer. */
export interface Forward {
  text: string;
  file: File | null;
  /** The card of the text's link, so forwarding does not contact the site again. */
  preview?: LinkPreview;
}

interface ForwardModalProps {
  userId: string;
  friends: FriendRow[];
  groups: ChatGroup[];
  onPickFriend: (friend: FriendRow) => void;
  onPickGroup: (groupId: string) => void;
  onClose: () => void;
}

/** Picks the chat a message goes to. Nothing is sent yet: it lands in that chat's composer. */
export function ForwardModal({
  userId,
  friends,
  groups,
  onPickFriend,
  onPickGroup,
  onClose,
}: Readonly<ForwardModalProps>) {
  const { t } = useTranslation("messapp");
  const chats = [
    ...friends.map((friend) => ({
      profile: friend.profile,
      initials: undefined,
      pick: () => onPickFriend(friend),
    })),
    ...groups.map((group) => ({
      profile: {
        id: group.id,
        username: groupTitle(group, userId, t("group")),
        unique_tag: null,
        public_key: null,
      },
      initials: groupInitials(group, userId),
      pick: () => onPickGroup(group.id),
    })),
  ];

  return (
    <Modal
      visible
      title={t("forward_to")}
      description={t("forward_hint")}
      onClose={onClose}
    >
      {chats.length === 0 && (
        <p className="friends__empty">{t("forward_nobody")}</p>
      )}
      <ul className="friends__group">
        {chats.map(({ profile, initials, pick }) => (
          <li key={profile.id} className="friends__row">
            <button type="button" className="friends__select" onClick={pick}>
              <PersonAvatar profile={profile} initials={initials} />
              <span className="friends__name">{shownName(profile)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
