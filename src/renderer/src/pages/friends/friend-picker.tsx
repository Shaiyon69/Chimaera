import { useTranslation } from "react-i18next";

import { CheckboxField } from "@renderer/components";
import type { MessappProfile } from "./messapp/api";
import { isNetworkError } from "./messapp/errors";
import { chatToken } from "./messapp/e2ee-chat";
import { groupErrorKey } from "./messapp/groups-core";
import { shownName } from "./messapp/profile-merge";

interface FriendPickerProps {
  friends: MessappProfile[];
  selected: string[];
  disabled: boolean;
  onChange: (selected: string[]) => void;
}

/** Checkboxes of friends to put in a group. */
export function FriendPicker({
  friends,
  selected,
  disabled,
  onChange,
}: Readonly<FriendPickerProps>) {
  const { t } = useTranslation("messapp");

  if (friends.length === 0) {
    return <p className="friends__empty">{t("no_friends_to_add")}</p>;
  }
  return (
    <fieldset className="friends__picker" disabled={disabled}>
      <legend className="friends__sr-only">{t("choose_friends")}</legend>
      {friends.map((friend) => (
        <CheckboxField
          key={friend.id}
          label={shownName(friend)}
          checked={selected.includes(friend.id)}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? [...selected, friend.id]
                : selected.filter((id) => id !== friend.id)
            )
          }
        />
      ))}
    </fieldset>
  );
}

/** The first of `people` without the new format, who would block sending for the whole group. */
export const findNotReady = async (people: MessappProfile[]) => {
  const token = await chatToken();
  const states = await Promise.all(
    people.map((person) => window.electron.chatPeerReady(token, person.id))
  );
  return people.find((_, index) => !states[index].ready);
};

export const groupErrorText = (err: unknown) =>
  groupErrorKey(err) ??
  (isNetworkError(err) ? "network_error" : "action_failed");
