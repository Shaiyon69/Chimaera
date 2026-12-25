import { logger } from "@renderer/logger";

const OFF_KEY = "messapp-message-sounds-off";
/** A tone held back by the browser's autoplay rule is stale after this. */
const MAX_DELAY_MS = 500;

interface Note {
  frequency: number;
  at: number;
  duration: number;
}

export const playsMessageSounds = () => {
  try {
    return localStorage.getItem(OFF_KEY) !== "1";
  } catch {
    return true;
  }
};

export const setPlaysMessageSounds = (on: boolean) => {
  if (on) localStorage.removeItem(OFF_KEY);
  else localStorage.setItem(OFF_KEY, "1");
};

let context: AudioContext | null = null;
let sleepTimer: ReturnType<typeof setTimeout> | undefined;

/** A running context keeps the sound device and its threads awake, even in silence. */
const sleepAfter = (seconds: number) => {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(() => void context?.suspend(), seconds * 1000);
};

const play = async (notes: Note[], volume: number) => {
  if (!playsMessageSounds()) return;
  try {
    clearTimeout(sleepTimer);
    context ??= new AudioContext();
    if (context.state !== "running") {
      const asked = Date.now();
      await context.resume();
      if (Date.now() - asked > MAX_DELAY_MS) return;
    }
    const now = context.currentTime;
    for (const { frequency, at, duration } of notes) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.connect(gain).connect(context.destination);
      oscillator.frequency.value = frequency;
      // Ramped both ways, because a hard start or stop clicks.
      gain.gain.setValueAtTime(0, now + at);
      gain.gain.linearRampToValueAtTime(volume, now + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + at + duration);
      oscillator.start(now + at);
      oscillator.stop(now + at + duration + 0.02);
    }
    // Longer than any tone, and than the gap between two rings.
    sleepAfter(5);
  } catch (err) {
    logger.error("Failed to play a message sound", err);
  }
};

// The same tones as Messapp.
export const playReceived = () =>
  void play(
    [
      { frequency: 800, at: 0, duration: 0.08 },
      { frequency: 1200, at: 0.04, duration: 0.1 },
    ],
    0.035
  );

export const playSent = () =>
  void play(
    [
      { frequency: 660, at: 0, duration: 0.07 },
      { frequency: 980, at: 0.05, duration: 0.08 },
    ],
    0.025
  );

// Calls: a rising phrase for one coming in, a soft double tone while waiting for an answer.
export const playRing = () =>
  void play(
    [
      { frequency: 660, at: 0, duration: 0.25 },
      { frequency: 880, at: 0.2, duration: 0.25 },
      { frequency: 1100, at: 0.4, duration: 0.45 },
      { frequency: 660, at: 1, duration: 0.25 },
      { frequency: 880, at: 1.2, duration: 0.25 },
      { frequency: 1100, at: 1.4, duration: 0.45 },
    ],
    0.08
  );

export const playCalling = () =>
  void play(
    [
      { frequency: 440, at: 0, duration: 0.8 },
      { frequency: 480, at: 0, duration: 0.8 },
    ],
    0.02
  );
