import type { ReactNode } from "react";
import cn from "classnames";
import { useMobileLayout } from "@renderer/device";

interface LibraryChipProps {
  label: string;
  /** Phones only: stands in for the name until the chip is on. */
  icon: ReactNode;
  count?: number;
  on: boolean;
  /** Fills its column, so there is room for the name on phones too. */
  wide?: boolean;
  onClick: () => void;
}

export function LibraryChip({
  label,
  icon,
  count,
  on,
  wide,
  onClick,
}: Readonly<LibraryChipProps>) {
  const mobileLayout = useMobileLayout();
  const iconOnly = mobileLayout && !on && !wide;

  return (
    <button
      type="button"
      className={cn("library__chip", {
        "library__chip--on": on,
        "library__chip--icon": iconOnly,
        "library__chip--wide": wide,
      })}
      aria-pressed={on}
      aria-label={iconOnly ? label : undefined}
      onClick={onClick}
    >
      {mobileLayout && icon}
      {!iconOnly && label}
      {!iconOnly && count !== undefined && (
        <span className="library__chip-count">{count}</span>
      )}
    </button>
  );
}
