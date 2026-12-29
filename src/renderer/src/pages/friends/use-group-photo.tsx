import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DeviceCameraIcon, TrashIcon } from "@primer/octicons-react";

import { logger } from "@renderer/logger";
import type { ChatInfoItem } from "./chat-info";
import type { ChatGroup } from "./messapp/api";
import { IMAGE_TYPES } from "./messapp/attachment-blob";
import { FILE_ERROR_KEYS, ImageError } from "./messapp/attachments";
import { isNetworkError } from "./messapp/errors";
import { saveGroupPhoto } from "./messapp/group-photo";
import { groupErrorKey } from "./messapp/groups-core";

const errorKey = (err: unknown) => {
  if (err instanceof ImageError) {
    return err.kind === "type"
      ? "picture_type_unsupported"
      : FILE_ERROR_KEYS[err.kind];
  }
  if (isNetworkError(err)) return "network_error";
  // Supabase errors are plain objects.
  const message = (err as { message?: unknown } | null)?.message ?? err;
  return groupErrorKey(message) ?? "action_failed";
};

/** The info screen's rows for a group's photo, which only its admins get. */
export function useGroupPhoto(
  userId: string,
  group: ChatGroup | undefined,
  onChanged?: () => Promise<void>
) {
  const { t } = useTranslation("messapp");
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isAdmin =
    group?.members.some((m) => m.profile.id === userId && m.role === "admin") ??
    false;

  const save = async (file: File | null) => {
    if (!group || busy) return;
    setBusy(true);
    setError(null);
    try {
      await saveGroupPhoto(userId, group, file);
      await onChanged?.();
    } catch (err) {
      logger.error("Failed to change the group photo", err);
      setError(t(errorKey(err)));
    } finally {
      setBusy(false);
    }
  };

  const items: ChatInfoItem[] = [
    {
      label: t(group?.photo_url ? "change_picture" : "add_picture"),
      icon: <DeviceCameraIcon size={16} />,
      show: isAdmin,
      value: busy ? t("saving") : undefined,
      onClick: () => !busy && inputRef.current?.click(),
    },
    {
      label: t("remove_picture"),
      icon: <TrashIcon size={16} />,
      show: isAdmin && !busy && Boolean(group?.photo_url),
      onClick: () => void save(null),
    },
  ];

  const picker = isAdmin && (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void save(file);
          // Lets the same file be picked again.
          event.target.value = "";
        }}
      />
      {error && (
        <p className="friends__error" role="alert">
          {error}
        </p>
      )}
    </>
  );

  return { items, picker };
}
