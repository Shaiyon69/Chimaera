import { useTranslation } from "react-i18next";
import { ChevronRightIcon, LockIcon } from "@primer/octicons-react";

export interface ChatInfoItem {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  /** Hidden when false. */
  show?: boolean;
  /** The current choice, beside the label. */
  value?: string;
  /** Opens another view of the same screen. */
  opens?: boolean;
}

interface ChatInfoProps {
  avatar: React.ReactNode;
  name: string;
  status: string | null;
  /** Round buttons under the name. */
  shortcuts: ChatInfoItem[];
  groups: ChatInfoItem[][];
}

const isShown = (item: ChatInfoItem) => item.show !== false;

/** Who the chat is with, and everything that can be done with it. */
export function ChatInfo({
  avatar,
  name,
  status,
  shortcuts,
  groups,
}: Readonly<ChatInfoProps>) {
  const { t } = useTranslation("messapp");
  return (
    <>
      <div className="friends__info-top">
        <span className="friends__avatar">{avatar}</span>
        <h4 className="friends__title">{name}</h4>
        {status && <span className="friends__status">{status}</span>}
        <span className="friends__info-lock">
          <LockIcon size={12} />
          {t("e2ee_badge")}
        </span>
      </div>

      <div className="friends__info-shortcuts">
        {shortcuts.filter(isShown).map(({ label, icon, onClick }) => (
          <button key={label} type="button" onClick={onClick}>
            <span>{icon}</span>
            {label}
          </button>
        ))}
      </div>

      {groups
        .map((items) => items.filter(isShown))
        .filter((items) => items.length > 0)
        .map((items) => (
          <ul key={items[0].label} className="friends__info-group">
            {items.map(({ label, icon, onClick, value, opens }) => (
              <li key={label}>
                <button type="button" onClick={onClick}>
                  {icon}
                  <span className="friends__info-label">{label}</span>
                  {value && <span className="friends__status">{value}</span>}
                  {opens && <ChevronRightIcon size={16} />}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}
