import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertIcon,
  CheckCircleFillIcon,
  XCircleFillIcon,
  XIcon,
} from "@primer/octicons-react";
import { useTranslation } from "react-i18next";

import { useMobileLayout } from "@renderer/device";

import "./toast.scss";
import cn from "classnames";

export interface ToastProps {
  visible: boolean;
  title: string;
  message?: string;
  /** "hint" is a small text-only pill that goes away by itself. On phones all types are pills. */
  type: "success" | "error" | "warning" | "hint";
  duration?: number;
  onClose: () => void;
}

// Matches the exit animation in toast.scss.
const CLOSING_MS = 200;

export function Toast({
  visible,
  title,
  message,
  type,
  duration = 2500,
  onClose,
}: Readonly<ToastProps>) {
  const mobileLayout = useMobileLayout();
  const { t } = useTranslation();
  const [isClosing, setIsClosing] = useState(false);
  const closingTimer = useRef<number>();

  const startAnimateClosing = useCallback(() => {
    setIsClosing(true);
    window.clearTimeout(closingTimer.current);
    closingTimer.current = window.setTimeout(onClose, CLOSING_MS);
  }, [onClose]);

  useEffect(() => {
    if (!visible) return undefined;

    const durationTimer = window.setTimeout(startAnimateClosing, duration);

    return () => {
      window.clearTimeout(durationTimer);
      window.clearTimeout(closingTimer.current);
      setIsClosing(false);
    };
  }, [startAnimateClosing, duration, visible]);

  if (!visible) return null;

  const icon = (
    <>
      {type === "success" && (
        <CheckCircleFillIcon className="toast__icon--success" />
      )}
      {type === "error" && <XCircleFillIcon className="toast__icon--error" />}
      {type === "warning" && <AlertIcon className="toast__icon--warning" />}
    </>
  );

  if (type === "hint" || mobileLayout) {
    return (
      <div
        className={cn("toast toast--hint", { "toast--closing": isClosing })}
        role="status"
      >
        {icon}
        <div>
          {title}
          {message && <p className="toast__hint-message">{message}</p>}
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn("toast", {
        "toast--closing": isClosing,
      })}
    >
      <div className="toast__content">
        <div className="toast__message-container">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: `8px`,
            }}
          >
            {icon}

            <span style={{ fontWeight: "bold", flex: 1 }}>{title}</span>

            <button
              type="button"
              className="toast__close-button"
              onClick={startAnimateClosing}
              aria-label={t("catalogue.close", { defaultValue: "Close" })}
            >
              <XIcon />
            </button>
          </div>

          {message && <p>{message}</p>}
        </div>
      </div>

      <div
        className="toast__progress"
        style={{ animationDuration: `${duration}ms` }}
        aria-hidden="true"
      />
    </div>
  );
}
