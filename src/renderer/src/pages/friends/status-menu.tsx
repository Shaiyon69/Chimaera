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
      title={label}
      items={PRESENCE_STATUSES.map((status) => ({
        label: t(status === "dnd" ? "dnd_choice" : status),
        icon: <PresenceDot status={status} />,
        onClick: () => setMyStatus(status),
      }))}
    >
      <button
        type="button"
        className="friends__menu friends__my-status"
        aria-label={label}
      >
        <PresenceDot status={mine} />
      </button>
    </DropdownMenu>
  );
}
