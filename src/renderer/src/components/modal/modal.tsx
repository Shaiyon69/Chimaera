import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "@primer/octicons-react";

import "./modal.scss";

import { isWebsite } from "@renderer/device";
import { Backdrop } from "../backdrop/backdrop";
import { useTranslation } from "react-i18next";
import cn from "classnames";

export interface ModalProps {
  visible: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  onClose: () => void;
  onCloseStart?: () => void;
  large?: boolean;
  noContentPadding?: boolean;
  children: React.ReactNode;
  clickOutsideToClose?: boolean;
  className?: string;
}

// Matches the exit animation in modal.scss and backdrop.scss.
const CLOSING_MS = 200;

export function Modal({
  visible,
  title,
  description,
  onClose,
  onCloseStart,
  large,
  noContentPadding,
  children,
  clickOutsideToClose = true,
  className,
}: ModalProps) {
  const [isClosing, setIsClosing] = useState(false);
  const modalContentRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  const { t } = useTranslation("modal");

  const handleCloseClick = useCallback(() => {
    onCloseStart?.();
    setIsClosing(true);

    window.setTimeout(() => {
      onClose();
      setIsClosing(false);
    }, CLOSING_MS);
  }, [onClose, onCloseStart]);

  const isTopMostModal = () => {
    if (
      document.querySelector(
        ".featurebase-widget-overlay.featurebase-display-block"
      )
    )
      return false;

    const openModals = document.querySelectorAll("[role=dialog]");

    return (
      openModals.length &&
      openModals[openModals.length - 1] === modalContentRef.current
    );
  };

  useEffect(() => {
    if (visible) {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape" && isTopMostModal()) {
          handleCloseClick();
        }
      };

      window.addEventListener("keydown", onKeyDown);

      return () => {
        window.removeEventListener("keydown", onKeyDown);
      };
    }

    return () => {};
  }, [handleCloseClick, visible]);

  useEffect(() => {
    if (clickOutsideToClose) {
      const onPointerDown = (e: PointerEvent) => {
        if (!isTopMostModal()) return;
        const target = e.target as Element | null;

        const hasOpenDropdownMenu =
          document.querySelector(".dropdown-menu__content") !== null;

        if (hasOpenDropdownMenu && !modalContentRef.current?.contains(target)) {
          return;
        }

        if (modalContentRef.current) {
          const clickedWithinModal = modalContentRef.current.contains(
            e.target as Node
          );

          if (!clickedWithinModal) {
            handleCloseClick();
          }
        }
      };

      window.addEventListener("pointerdown", onPointerDown, true);

      return () => {
        window.removeEventListener("pointerdown", onPointerDown, true);
      };
    }

    return () => {};
  }, [clickOutsideToClose, handleCloseClick]);

  // Closing removes the focused button, which would leave the keyboard at the top of the page.
  useEffect(() => {
    if (!visible) return () => {};
    const opener = document.activeElement;
    // Else Tab and a screen reader go on behind the dialog. The PC app keeps the focus it had.
    if (isWebsite && !modalContentRef.current?.contains(opener))
      modalContentRef.current?.focus();
    return () => {
      // Whatever took the focus meanwhile, such as a next modal, keeps it.
      if (document.activeElement !== document.body) return;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [visible]);

  if (!visible) return null;

  return createPortal(
    <Backdrop isClosing={isClosing}>
      <div
        className={cn(
          "modal",
          {
            "modal--closing": isClosing,
            "modal--large": large,
          },
          className
        )}
        role="dialog"
        tabIndex={isWebsite ? -1 : undefined}
        aria-modal={isWebsite || undefined}
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        ref={modalContentRef}
        data-hydra-dialog
      >
        <div className="modal__header">
          <div className="modal__header-title">
            <h3 id={titleId}>{title}</h3>
            {description && <p id={descriptionId}>{description}</p>}
          </div>

          <button
            type="button"
            onClick={handleCloseClick}
            className="modal__close-button"
            aria-label={t("close")}
          >
            <XIcon className="modal__close-button-icon" size={24} />
          </button>
        </div>
        <div
          className={cn("modal__content", {
            "modal__content--no-padding": noContentPadding,
          })}
        >
          {children}
        </div>
      </div>
    </Backdrop>,
    document.body
  );
}
