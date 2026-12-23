import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PaperAirplaneIcon } from "@primer/octicons-react";

import { Button, Modal } from "@renderer/components";
import {
  BUBBLE_EFFECTS,
  SCREEN_EFFECTS,
  WORD_EFFECTS,
  isScreenEffect,
  parseMessageEffect,
  type MessageEffect,
  type WordEffect,
} from "./messapp/effects-core";
import { MessageText } from "./message-text";
import { ScreenEffect } from "./screen-effect";

interface EffectModalProps {
  draft: string;
  /** The chat's theme, as the modal is drawn outside the chat. */
  style: React.CSSProperties;
  /** Each returns the draft with the effect in it. */
  withMessageEffect: (effect: MessageEffect) => string;
  withWordEffect: (effect: WordEffect) => string;
  onUse: (text: string) => void;
  /** Left out while an old message is being edited. */
  onSend?: (text: string) => void;
  onClose: () => void;
}

/** Tries effects on the message being written, before it is sent. */
export function EffectModal({
  draft,
  style,
  withMessageEffect,
  withWordEffect,
  onUse,
  onSend,
  onClose,
}: Readonly<EffectModalProps>) {
  const { t } = useTranslation("messapp");
  const [picked, setPicked] = useState<WordEffect | MessageEffect | null>(null);
  const [text, setText] = useState(draft);
  // Goes up on each tap, so the same effect can play again.
  const [plays, setPlays] = useState(0);
  const [onScreen, setOnScreen] = useState(false);

  const { effect, text: words } = parseMessageEffect(text);

  const tryOut = (choice: WordEffect | MessageEffect, next: string) => {
    setPicked(choice);
    setText(next);
    setPlays((n) => n + 1);
    setOnScreen(
      isScreenEffect(parseMessageEffect(next).effect) &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  };

  return (
    <Modal
      visible
      title={t("effects")}
      description={t("effects_hint")}
      onClose={onClose}
    >
      <div className="friends__look">
        <div className="friends__effect-stage" style={style}>
          <div
            key={plays}
            className={`friends__bubble friends__bubble--mine ${effect && !isScreenEffect(effect) ? `friends__play--${effect}` : ""}`}
          >
            <MessageText text={words} />
          </div>
        </div>
        <h3 className="friends__heading">{t("effects_words")}</h3>
        <div className="friends__look-grid">
          {WORD_EFFECTS.map((effect) => (
            <button
              key={effect}
              type="button"
              className="friends__look-option friends__effect-option"
              aria-pressed={picked === effect}
              onClick={() => tryOut(effect, withWordEffect(effect))}
            >
              <MessageText text={`{${effect}|${t(`effect_${effect}`)}}`} />
            </button>
          ))}
        </div>
        <h3 className="friends__heading">{t("effects_message")}</h3>
        <div className="friends__look-grid">
          {[...BUBBLE_EFFECTS, ...SCREEN_EFFECTS].map((effect) => (
            <button
              key={effect}
              type="button"
              className="friends__look-option friends__effect-option"
              aria-pressed={picked === effect}
              onClick={() => tryOut(effect, withMessageEffect(effect))}
            >
              {t(`effect_${effect}`)}
            </button>
          ))}
        </div>
        <div className="friends__effect-actions">
          <Button
            theme={onSend ? "outline" : "primary"}
            disabled={!picked}
            onClick={() => onUse(text)}
          >
            {t("effect_use")}
          </Button>
          {onSend && (
            <Button disabled={!picked} onClick={() => onSend(text)}>
              <PaperAirplaneIcon size={16} />
              {t("send")}
            </Button>
          )}
        </div>
      </div>
      {onScreen && isScreenEffect(effect) && (
        <ScreenEffect
          key={plays}
          effect={effect}
          onDone={() => setOnScreen(false)}
        />
      )}
    </Modal>
  );
}
