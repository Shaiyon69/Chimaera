import { useEffect, useState } from "react";

import {
  claimFreshEffect,
  effectOf,
  isScreenEffect,
  type ScreenEffectName,
} from "./messapp/effects-core";
import type { ChatLine } from "./messapp/e2ee-lines";

interface EffectBubbleProps {
  line: ChatLine;
  className: string;
  onScreenEffect: (effect: ScreenEffectName) => void;
  children: React.ReactNode;
}

/** A message bubble that plays its effect once, when the message has just been sent. */
export function EffectBubble({
  line,
  className,
  onScreenEffect,
  children,
}: Readonly<EffectBubbleProps>) {
  const [effect] = useState(() => {
    const own = line.text ? effectOf(line.text) : null;
    if (!own || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return null;
    }
    return claimFreshEffect({ ...line, text: line.text ?? "" }) ? own : null;
  });

  useEffect(() => {
    if (isScreenEffect(effect)) onScreenEffect(effect);
  }, [effect, onScreenEffect]);

  return (
    <div
      className={`${className} ${effect && !isScreenEffect(effect) ? `friends__play--${effect}` : ""}`}
    >
      {children}
    </div>
  );
}
