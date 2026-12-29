import { WarningCircleIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";

// The icon keeps an error apart from a hint without relying on red.
export const Wrong = ({ children }: Readonly<{ children: ReactNode }>) => (
  <span className="link-form__error">
    <WarningCircleIcon size={18} aria-hidden />
    <span>{children}</span>
  </span>
);
