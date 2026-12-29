import { useTranslation } from "react-i18next";
import { PencilIcon } from "@primer/octicons-react";

import { useQuickReactions } from "./messapp/quick-reactions";

interface ReactBarProps {
  myReaction?: string;
  onReact: (emoji: string) => void;
  onEdit: () => void;
}

/** The quick reactions on top of a message's menu. */
export function ReactBar({
  myReaction,
  onReact,
  onEdit,
}: Readonly<ReactBarProps>) {
  const { t } = useTranslation("messapp");
  return (
    <div className="friends__react-bar" role="group" aria-label={t("react")}>
      {useQuickReactions().map((emoji) => (
        <button
          key={emoji}
          type="button"
          className="friends__tool"
          aria-label={t("react_with", { emoji })}
          aria-pressed={emoji === myReaction}
          onClick={() => onReact(emoji)}
        >
          {emoji}
        </button>
      ))}
      <button
        type="button"
        className="friends__tool"
        aria-label={t("quick_reactions")}
        title={t("quick_reactions")}
        onClick={onEdit}
      >
        <PencilIcon size={16} />
      </button>
    </div>
  );
}
