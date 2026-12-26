import { useState } from "react";
import { CheckIcon } from "@primer/octicons-react";
import cn from "classnames";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { useTapTrigger } from "./tap-trigger";
import "./dropdown-menu.scss";

export interface DropdownMenuItem {
  icon?: React.ReactNode;
  label: string;
  disabled?: boolean;
  /** Set on every item of a menu that picks one of them. */
  checked?: boolean;
  show?: boolean;
  onClick?: () => void;
}

interface DropdownMenuProps {
  children: React.ReactNode;
  title?: string;
  className?: string;
  loop?: boolean;
  items: DropdownMenuItem[];
  sideOffset?: number;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  alignOffset?: number;
  collisionPadding?: number;
  /** Runs once the menu has closed; prevent the event to send focus elsewhere than the trigger. */
  onCloseAutoFocus?: (event: Event) => void;
}

export function DropdownMenu({
  children,
  title,
  className,
  items,
  sideOffset = 5,
  side = "bottom",
  loop = true,
  align = "center",
  alignOffset = 0,
  collisionPadding = 16,
  onCloseAutoFocus,
}: Readonly<DropdownMenuProps>) {
  const [open, setOpen] = useState(false);
  const tapTrigger = useTapTrigger(open, setOpen);

  return (
    <DropdownMenuPrimitive.Root open={open} onOpenChange={setOpen}>
      <DropdownMenuPrimitive.Trigger asChild {...tapTrigger}>
        <div aria-label={title}>{children}</div>
      </DropdownMenuPrimitive.Trigger>

      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          sideOffset={sideOffset}
          side={side}
          loop={loop}
          align={align}
          alignOffset={alignOffset}
          collisionPadding={collisionPadding}
          onCloseAutoFocus={onCloseAutoFocus}
          className={cn("dropdown-menu__content", className)}
        >
          {title && (
            <>
              <DropdownMenuPrimitive.Group className="dropdown-menu__group">
                <div className="dropdown-menu__title-bar">{title}</div>
              </DropdownMenuPrimitive.Group>
              <DropdownMenuPrimitive.Separator className="dropdown-menu__separator" />
            </>
          )}

          <DropdownMenuPrimitive.Group className="dropdown-menu__group">
            {items.map(
              (item) =>
                item.show !== false && (
                  <DropdownMenuPrimitive.Item
                    key={item.label}
                    aria-label={item.label}
                    onSelect={item.onClick}
                    {...(item.checked !== undefined && {
                      role: "menuitemradio",
                      "aria-checked": item.checked,
                    })}
                    className={`dropdown-menu__item ${item.disabled ? "dropdown-menu__item--disabled" : ""}`}
                    disabled={item.disabled}
                  >
                    {item.icon && (
                      <div className="dropdown-menu__item-icon">
                        {item.icon}
                      </div>
                    )}
                    {item.label}
                    {item.checked && (
                      <CheckIcon size={14} className="dropdown-menu__check" />
                    )}
                  </DropdownMenuPrimitive.Item>
                )
            )}
          </DropdownMenuPrimitive.Group>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
