import type { ReactNode } from "react";
import cn from "classnames";
import { isMobile } from "@renderer/helpers";

interface LibraryChipProps {
  label: string;
  /** Phones only: stands in for the name until the chip is on. */
  icon: ReactNode;
  count?: number;
  on: boolean;
  onClick: () => void;
}

export function LibraryChip({
  label,
  icon,
  count,
  on,
  onClick,
}: Readonly<LibraryChipProps>) {
  const iconOnly = isMobile && !on;

  return (
    <button
      type="button"
      className={cn("library__chip", {
        "library__chip--on": on,
        "library__chip--icon": iconOnly,
      })}
      aria-pressed={on}
      aria-label={iconOnly ? label : undefined}
      onClick={onClick}
    >
      {isMobile && icon}
      {!iconOnly && label}
      {!iconOnly && count !== undefined && (
        <span className="library__chip-count">{count}</span>
      )}
    </button>
  );
}
