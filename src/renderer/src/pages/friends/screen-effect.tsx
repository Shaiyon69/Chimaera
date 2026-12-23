import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { ScreenEffectName } from "./messapp/effects-core";

const PLAY_MS = 4000;
const COLORS = [
  "#adc6ff",
  "#7fa7e0",
  "#3b82f6",
  "#e8c77d",
  "#e0e0e0",
  "#e5676f",
];

interface Particle {
  className?: string;
  glyph?: string;
  sparks?: number;
  style?: Record<`--${string}`, string | number>;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
const times = <T,>(count: number, make: (i: number) => T) =>
  Array.from({ length: count }, (_, i) => make(i));

const PARTICLES: Record<ScreenEffectName, () => Particle[]> = {
  confetti: () =>
    times(90, () => ({
      style: {
        "--x": `${rand(0, 100)}vw`,
        "--drift": `${rand(-15, 15)}vw`,
        "--delay": `${rand(0, 1)}s`,
        "--dur": `${rand(2.2, 3.2)}s`,
        "--spin": `${rand(-720, 720)}deg`,
        "--w": `${rand(6, 10)}px`,
        "--c": pick(COLORS),
      },
    })),
  balloons: () =>
    times(16, () => ({
      style: {
        "--x": `${rand(-5, 95)}vw`,
        "--sway": `${rand(-6, 6)}vw`,
        "--delay": `${rand(0, 1.2)}s`,
        "--dur": `${rand(2.6, 3.4)}s`,
        "--size": `${rand(56, 84)}px`,
        "--c": pick(COLORS),
      },
    })),
  fireworks: () =>
    times(6, (i) => ({
      style: {
        "--x": `${rand(15, 85)}vw`,
        "--y": `${rand(15, 55)}vh`,
        "--delay": `${i * 0.45 + rand(0, 0.2)}s`,
        "--c": pick(COLORS),
      },
      sparks: 28,
    })),
  lasers: () =>
    times(10, (i) => ({
      style: {
        "--a": `${i * 36 + rand(-10, 10)}deg`,
        "--delay": `${rand(0, 0.4)}s`,
        "--c": pick(COLORS),
      },
    })),
  love: () => [
    { className: "friends__screen-heart", glyph: "❤️" },
    ...times(16, () => ({
      glyph: pick(["❤️", "💖", "💕"]),
      style: {
        "--x": `${rand(5, 95)}vw`,
        "--drift": `${rand(-10, 10)}vw`,
        "--delay": `${rand(0.3, 1.8)}s`,
        "--dur": `${rand(1.8, 2.6)}s`,
        "--scale": rand(0.7, 1.4),
      },
    })),
  ],
  celebration: () =>
    times(70, () => ({
      style: {
        "--a": `${rand(95, 175)}deg`,
        "--d": `${rand(30, 110)}vmax`,
        "--delay": `${rand(0, 1.6)}s`,
        "--size": `${rand(3, 7)}px`,
      },
    })),
};

/** Plays one effect over the whole window, then calls `onDone`. Mount it with a new key to replay. */
export function ScreenEffect({
  effect,
  onDone,
}: Readonly<{ effect: ScreenEffectName; onDone: () => void }>) {
  const [particles] = useState(() => PARTICLES[effect]());

  useEffect(() => {
    const timer = setTimeout(onDone, PLAY_MS);
    return () => clearTimeout(timer);
  }, [onDone]);

  // On the body: a transformed ancestor would shrink "fixed" to its own box.
  return createPortal(
    <div
      className={`friends__screen friends__screen--${effect}`}
      aria-hidden="true"
    >
      {particles.map(({ className, glyph, sparks = 0, style }, i) => (
        <span
          key={i}
          className={className}
          style={style as React.CSSProperties}
        >
          {glyph}
          {times(sparks, (spark) => (
            <i
              key={spark}
              style={
                { "--a": `${(spark * 360) / sparks}deg` } as React.CSSProperties
              }
            />
          ))}
        </span>
      ))}
    </div>,
    document.body
  );
}
