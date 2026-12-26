import { ChevronDownIcon } from "@primer/octicons-react";
import { useTranslation } from "react-i18next";

import { DropdownMenu } from "@renderer/components/dropdown-menu/dropdown-menu";
import { setMyStatus, useMyStatus } from "./messapp/my-status";
import { PRESENCE_STATUSES } from "./messapp/presence-core";
import { PresenceDot } from "./presence-dot";

/** Beside the chat search: what friends see, and whether messages may interrupt. */
export function StatusMenu() {
  const { t } = useTranslation("messapp");
  const mine = useMyStatus();
  const label = t("your_status", { status: t(mine) });
  return (
    <DropdownMenu
      align="end"
      className="friends__statuses"
      items={PRESENCE_STATUSES.map((status) => ({
        label: t(status),
        icon: <PresenceDot status={status} />,
        checked: status === mine,
        onClick: () => setMyStatus(status),
      }))}
    >
      <button
        type="button"
        className="friends__menu friends__my-status"
        aria-label={label}
        title={label}
      >
        <PresenceDot status={mine} />
        <ChevronDownIcon size={12} />
      </button>
    </DropdownMenu>
  );
}
