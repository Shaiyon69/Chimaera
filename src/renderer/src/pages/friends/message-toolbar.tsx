import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  KebabHorizontalIcon,
  PencilIcon,
  ReplyIcon,
  SmileyIcon,
  XIcon,
} from "@primer/octicons-react";

import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { useQuickReactions } from "./messapp/quick-reactions";

export interface MessageAction {
  id: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  /** Runs once the menu has closed, for an action that moves the focus itself. */
  movesFocus?: boolean;
}

interface MessageToolbarProps {
  /** When it was sent. */
  time: React.ReactNode;
  myReaction?: string;
  onReply: () => void;
  onReact: (emoji: string) => void;
  onEditReactions: () => void;
  /** The rest of what this message allows, shared with the right-click menu. */
  actions: MessageAction[];
}

// Outside the component: an inline ref would take the focus again on every render.
const focusOnMount = (el: HTMLButtonElement | null) => el?.focus();

/** What can be done with one message; shown while it is hovered or focused. */
export function MessageToolbar({
  time,
  myReaction,
  onReply,
  onReact,
  onEditReactions,
  actions,
}: Readonly<MessageToolbarProps>) {
  const { t } = useTranslation("messapp");
  const quickReactions = useQuickReactions();
  const [picking, setPicking] = useState(false);
  const afterCloseRef = useRef<(() => void) | null>(null);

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
        {quickReactions.map((emoji, index) => (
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
          aria-label={t("quick_reactions")}
          title={t("quick_reactions")}
          onKeyDown={closeOnEscape}
          onClick={() => {
            setPicking(false);
            onEditReactions();
          }}
        >
          <PencilIcon size={14} />
        </button>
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

  return (
    <div className="friends__tools">
      {time}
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
        // An open menu holds the focus, so nothing else can take it before.
        onCloseAutoFocus={(event) => {
          const run = afterCloseRef.current;
          if (!run) return;
          afterCloseRef.current = null;
          event.preventDefault();
          run();
        }}
        items={actions.map(({ label, icon, movesFocus, onClick }) => ({
          label,
          icon,
          onClick: () => {
            if (movesFocus) afterCloseRef.current = onClick;
            else onClick();
          },
        }))}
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
