import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, XIcon } from "@primer/octicons-react";

import { useMobileLayout } from "@renderer/device";

interface ChatPaneProps {
  title: string;
  /** Absent on the first view. */
  onBack?: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

/** The chat's info screen: slides in beside the messages, or over the whole chat on a phone. */
export function ChatPane({
  title,
  onBack,
  onClose,
  children,
}: Readonly<ChatPaneProps>) {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation("messapp");
  const paneRef = useRef<HTMLElement>(null);

  // Closing hands the focus back to the button that opened it.
  useEffect(() => {
    const opener = document.activeElement;
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  // A new view removes the button that had the focus; Escape must still work.
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane?.contains(document.activeElement)) {
      pane?.focus({ preventScroll: true });
    }
  }, [title]);

  const showBack = mobileLayout || onBack;
  return (
    // Escape bubbles up from whatever has the focus inside; the screen itself is not a control.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      ref={paneRef}
      className="friends__pane"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(event) => {
        // A dialog or photo opened from here closes first.
        if (event.key !== "Escape" || document.querySelector("[role=dialog]"))
          return;
        (onBack ?? onClose)();
      }}
    >
      <header className="friends__pane-header">
        {showBack && (
          <button
            type="button"
            className="friends__menu"
            aria-label={t(onBack ? "back_to_chat_info" : "back_to_chat")}
            // Android's Back presses this one (use-android-back.ts).
            data-chat-back
            onClick={onBack ?? onClose}
          >
            <ArrowLeftIcon size={20} />
          </button>
        )}
        <h3>{title}</h3>
        {!mobileLayout && (
          <button
            type="button"
            className="friends__menu"
            aria-label={t("modal:close")}
            onClick={onClose}
          >
            <XIcon size={16} />
          </button>
        )}
      </header>
      {/* Keyed: each view starts at its top. */}
      <div key={title} className="friends__pane-body">
        {children}
      </div>
    </aside>
  );
}
