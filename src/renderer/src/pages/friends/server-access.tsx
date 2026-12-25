import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LockIcon } from "@primer/octicons-react";

import { SelectField } from "@renderer/components";
import { SkeletonRows } from "@renderer/components/skeleton-rows/skeleton-rows";
import { logger } from "@renderer/logger";
import { Checklist } from "./friend-picker";
import { shownName } from "./messapp/profile-merge";
import { fetchServerMembers, fetchServerRoles } from "./messapp/servers";
import {
  allowedKeys,
  canManage,
  isPrivate,
  type AccessRow,
} from "./messapp/servers-core";

/** Who sees a category or channel, as picked in its dialog. */
export interface AccessChoice {
  /** `category` is for channels: whoever sees the category. */
  mode: "category" | "everyone" | "chosen";
  /** Kept while another mode is picked, so going back loses nothing. */
  allowed: string[];
}

export const accessChoice = (rows: AccessRow[] | null): AccessChoice => {
  if (!rows) return { mode: "category", allowed: [] };
  // shortcut: MESSAPP can also hide a place from one role or person. Those stay shut out but are
  // not shown here. List them if people start wondering why someone can't see a channel.
  return {
    mode: isPrivate(rows) ? "chosen" : "everyone",
    allowed: allowedKeys(rows),
  };
};

export function PrivateMark() {
  const { t } = useTranslation("messapp");
  return <LockIcon size={16} aria-label={t("private")} />;
}

type Options = { id: string; label: string }[];

const loadOptions = async (serverId: string) => {
  const [roles, members] = await Promise.all([
    fetchServerRoles(serverId),
    fetchServerMembers(serverId),
  ]);
  return {
    roles: roles.map(({ id, name }) => ({ id: `role:${id}`, label: name })),
    // Owners and admins see everything anyway.
    people: members
      .filter((member) => !canManage(member.rank))
      .map(({ profile }) => ({
        id: `member:${profile.id}`,
        label: shownName(profile),
      })),
  };
};

interface AccessFieldProps {
  serverId: string;
  /** Channels can follow their category; a category has nothing to follow. */
  inCategory: boolean;
  value: AccessChoice;
  disabled: boolean;
  onChange: (value: AccessChoice) => void;
}

export function AccessField({
  serverId,
  inCategory,
  value,
  disabled,
  onChange,
}: Readonly<AccessFieldProps>) {
  const { t } = useTranslation("messapp");
  const [options, setOptions] = useState<{
    roles: Options;
    people: Options;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const choosing = value.mode === "chosen";

  // Asked for only when needed; picking the choice again tries again.
  useEffect(() => {
    if (!choosing) return;
    let stale = false;
    setFailed(false);
    loadOptions(serverId)
      .then((loaded) => {
        if (!stale) setOptions(loaded);
      })
      .catch((err) => {
        logger.error("Failed to load a server's roles and members", err);
        if (!stale) setFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [choosing, serverId]);

  const modes: AccessChoice["mode"][] = inCategory
    ? ["category", "everyone", "chosen"]
    : ["everyone", "chosen"];
  const list = (label: string, items: Options) =>
    items.length > 0 && (
      <Checklist
        label={label}
        showLabel
        options={items}
        selected={value.allowed}
        disabled={disabled}
        onChange={(allowed) => onChange({ ...value, allowed })}
      />
    );

  return (
    <>
      <SelectField
        label={t("who_can_see")}
        value={value.mode}
        disabled={disabled}
        onChange={(event) =>
          onChange({
            ...value,
            mode: event.target.value as AccessChoice["mode"],
          })
        }
        options={modes.map((mode) => ({
          key: mode,
          value: mode,
          label: t(`access_${mode}`),
        }))}
      />
      {choosing && (
        <>
          <p className="friends__hint">{t("access_chosen_hint")}</p>
          {failed && (
            <p className="friends__error" role="alert">
              {t("members_failed")}
            </p>
          )}
          {!options && !failed && (
            <SkeletonRows label={t("loading_members")} count={2} />
          )}
          {options && list(t("roles"), options.roles)}
          {options && list(t("members"), options.people)}
        </>
      )}
    </>
  );
}
