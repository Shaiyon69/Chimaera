import { useTranslation } from "react-i18next";

import { CheckboxField } from "@renderer/components";
import type { MessappProfile } from "./messapp/api";
import { isNetworkError } from "./messapp/errors";
import { chatToken } from "./messapp/e2ee-chat";
import { groupErrorKey } from "./messapp/groups-core";
import { shownName } from "./messapp/profile-merge";

interface ChecklistProps {
  label: string;
  /** Otherwise only screen readers get the label. */
  showLabel?: boolean;
  options: { id: string; label: string }[];
  selected: string[];
  disabled: boolean;
  onChange: (selected: string[]) => void;
}

export function Checklist({
  label,
  showLabel,
  options,
  selected,
  disabled,
  onChange,
}: Readonly<ChecklistProps>) {
  return (
    <fieldset className="friends__picker" disabled={disabled}>
      <legend className={showLabel ? undefined : "friends__sr-only"}>
        {label}
      </legend>
      {options.map((option) => (
        <CheckboxField
          key={option.id}
          label={option.label}
          checked={selected.includes(option.id)}
          onChange={(event) =>
            onChange(
              event.target.checked
                ? [...selected, option.id]
                : selected.filter((id) => id !== option.id)
            )
          }
        />
      ))}
    </fieldset>
  );
}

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
    <Checklist
      label={t("choose_friends")}
      options={friends.map((friend) => ({
        id: friend.id,
        label: shownName(friend),
      }))}
      selected={selected}
      disabled={disabled}
      onChange={onChange}
    />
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
