import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Modal, TextField } from "@renderer/components";

import {
  setQuickReactions,
  useQuickReactions,
} from "./messapp/quick-reactions";
import {
  REACTION_CHOICES,
  asEmoji,
  replaceQuickReaction,
} from "./messapp/reactions-core";

interface QuickReactionsModalProps {
  visible: boolean;
  onClose: () => void;
}

/** Choose a place, then the emoji that goes there. Saved at once. */
export function QuickReactionsModal({
  visible,
  onClose,
}: Readonly<QuickReactionsModalProps>) {
  const { t } = useTranslation("messapp");
  const quick = useQuickReactions();
  const [place, setPlace] = useState(0);
  const [typed, setTyped] = useState("");

  const choose = (emoji: string) => {
    setQuickReactions(replaceQuickReaction(quick, place, emoji));
    setTyped("");
  };

  const type = (text: string) => {
    const emoji = asEmoji(text);
    if (emoji) choose(emoji);
    else setTyped(text);
  };

  return (
    <Modal
      visible={visible}
      title={t("quick_reactions")}
      description={t("quick_reactions_hint")}
      onClose={onClose}
    >
      <div className="friends__quick">
        <div className="friends__quick-places">
          {quick.map((emoji, index) => (
            <button
              key={emoji}
              type="button"
              className="friends__quick-emoji"
              aria-label={t("quick_reaction_place", {
                place: index + 1,
                emoji,
              })}
              aria-pressed={index === place}
              onClick={() => setPlace(index)}
            >
              {emoji}
            </button>
          ))}
        </div>
        <div className="friends__quick-choices">
          {REACTION_CHOICES.map((emoji) => (
            <button
              key={emoji}
              type="button"
              className="friends__quick-emoji"
              onClick={() => choose(emoji)}
            >
              {emoji}
            </button>
          ))}
        </div>
        <TextField
          label={t("quick_reaction_other")}
          value={typed}
          autoComplete="off"
          onChange={(event) => type(event.target.value)}
        />
      </div>
    </Modal>
  );
}
