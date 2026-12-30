import { useEffect, useRef } from "react";

import { isAndroidApp, isWebsite } from "@renderer/device";
import { logger } from "@renderer/logger";

import type { IncomingCall } from "./call-ring";
import {
  joinCall,
  leaveCall,
  toggleDeafen,
  toggleMute,
  type CallState,
} from "./call-session";
import { toCallView, type CallCommand, type CallView } from "./call-view-core";
import {
  syncWatchers,
  takeScreenSignal,
  unwatchScreen,
  watchScreen,
} from "./call-watch";
import { usePeople } from "./use-people";

const hasOverlay = !isAndroidApp && !isWebsite;

/** One after another, or an older view could arrive last. */
let publishing: Promise<void> = Promise.resolve();
const publish = (view: CallView | null) => {
  publishing = publishing
    .then(() => window.electron.publishCall(view))
    .catch((err) => logger.warn("Failed to show the call in the overlay", err));
};

interface CallBridge {
  userId: string | null;
  call: CallState | null;
  incoming: IncomingCall | null;
  onAnswer: (video: boolean) => void;
  onDecline: () => void;
}

/** Shows this window's call in the in-game overlay, and takes the overlay's buttons. */
export const useCallBridge = (bridge: CallBridge) => {
  const { call, incoming } = bridge;
  const people = usePeople(
    call && hasOverlay
      ? [call.me, ...call.peers].map((peer) => peer.profileId)
      : []
  );
  // As text, so a change the overlay does not show is not sent.
  const view = JSON.stringify(toCallView(call, incoming, people));
  useEffect(() => {
    if (hasOverlay) publish(JSON.parse(view));
  }, [view]);

  const media = call?.media;
  useEffect(() => {
    if (hasOverlay) syncWatchers();
  }, [media]);

  const latest = useRef(bridge);
  useEffect(() => {
    latest.current = bridge;
  });
  useEffect(() => {
    if (!hasOverlay) return;
    const onCommand = (command: CallCommand) => {
      const { userId, incoming: ringing, onAnswer, onDecline } = latest.current;
      switch (command.type) {
        case "mute":
          return toggleMute();
        case "deafen":
          return toggleDeafen();
        case "leave":
          return leaveCall();
        case "answer":
          // The call it was pressed for may have stopped, and another one rings.
          if (ringing?.ring.id === command.ring) onAnswer(command.video);
          return;
        case "decline":
          if (ringing?.ring.id === command.ring) onDecline();
          return;
        case "watch":
          return watchScreen(command.window, command.key);
        case "unwatch":
          return unwatchScreen(command.window, command.key);
        case "watch_signal":
          return takeScreenSignal(command.window, command.signal);
        case "join":
          if (userId) {
            void joinCall(
              command.place,
              userId,
              command.video,
              command.answering
            );
          }
      }
    };
    return window.electron.onCallCommand((command) => void onCommand(command));
  }, []);
};
