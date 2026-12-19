import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CopyIcon,
  EyeClosedIcon,
  KebabHorizontalIcon,
  PencilIcon,
  ReplyIcon,
  SmileyIcon,
  TrashIcon,
  XIcon,
} from "@primer/octicons-react";

import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { QUICK_REACTIONS } from "./messapp/reactions-core";

interface MessageToolbarProps {
  mine: boolean;
  /** Nothing readable to copy or edit in an image without a caption, or an undecryptable message. */
  hasText: boolean;
  hasImage: boolean;
  unreadable: boolean;
  myReaction?: string;
  onReply: () => void;
  onReact: (emoji: string) => void;
  onCopy: () => void;
  onEdit: () => void;
  /** Left out where hiding or unsending is not supported yet (the new chat format). */
  onHide?: () => void;
  onUnsend?: () => void;
}

// Outside the component: an inline ref would take the focus again on every render.
const focusOnMount = (el: HTMLButtonElement | null) => el?.focus();

/** What can be done with one message; shown while it is hovered or focused. */
export function MessageToolbar({
  mine,
  hasText,
  hasImage,
  unreadable,
  myReaction,
  onReply,
  onReact,
  onCopy,
  onEdit,
  onHide,
  onUnsend,
}: Readonly<MessageToolbarProps>) {
  const { t } = useTranslation("messapp");
  const [picking, setPicking] = useState(false);
  const editOnCloseRef = useRef(false);

  if (picking) {
    const closeOnEscape = (event: React.KeyboardEvent) => {
      if (event.key === "Escape") setPicking(false);
    };

    return (
      <div
        className="friends__tools friends__tools--open"
        role="group"
        aria-label={t("react")}
      >
        {QUICK_REACTIONS.map((emoji, index) => (
          <button
            key={emoji}
            type="button"
            className="friends__tool"
            // Opened by the button this strip replaces, so focus has to follow it.
            ref={index === 0 ? focusOnMount : undefined}
            aria-label={t("react_with", { emoji })}
            aria-pressed={emoji === myReaction}
            onKeyDown={closeOnEscape}
            onClick={() => {
              setPicking(false);
              onReact(emoji);
            }}
          >
            {emoji}
          </button>
        ))}
        <button
          type="button"
          className="friends__tool"
          aria-label={t("cancel")}
          onKeyDown={closeOnEscape}
          onClick={() => setPicking(false)}
        >
          <XIcon size={14} />
        </button>
      </div>
    );
  }

  const editLabel = hasImage
    ? t(hasText ? "edit_caption" : "add_caption")
    : t("edit");

  return (
    <div className="friends__tools">
      <button
        type="button"
        className="friends__tool"
        aria-label={t("reply")}
        title={t("reply")}
        onClick={onReply}
      >
        <ReplyIcon size={14} />
      </button>
      <button
        type="button"
        className="friends__tool"
        aria-label={t("react")}
        title={t("react")}
        onClick={() => setPicking(true)}
      >
        <SmileyIcon size={14} />
      </button>
      <DropdownMenu
        align="end"
        // An open menu holds the focus, so the composer can only take it after.
        onCloseAutoFocus={(event) => {
          if (!editOnCloseRef.current) return;
          editOnCloseRef.current = false;
          event.preventDefault();
          onEdit();
        }}
        items={[
          {
            label: t("copy"),
            icon: <CopyIcon size={16} />,
            show: hasText,
            onClick: onCopy,
          },
          {
            label: editLabel,
            icon: <PencilIcon size={16} />,
            show: mine && !unreadable,
            onClick: () => {
              editOnCloseRef.current = true;
            },
          },
          {
            label: t("hide_message"),
            icon: <EyeClosedIcon size={16} />,
            show: Boolean(onHide),
            onClick: () => onHide?.(),
          },
          {
            label: t("unsend"),
            icon: <TrashIcon size={16} />,
            show: mine && Boolean(onUnsend),
            onClick: () => onUnsend?.(),
          },
        ]}
      >
        <button
          type="button"
          className="friends__tool"
          aria-label={t("more_actions")}
          title={t("more_actions")}
        >
          <KebabHorizontalIcon size={14} />
        </button>
      </DropdownMenu>
    </div>
  );
}
