import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { openLink } from "../friends/messapp/call-link";
import type {
  CallScreen,
  ScreenWindow,
} from "../friends/messapp/call-view-core";
import { usePlayer } from "../friends/messapp/use-player";
import { sendCallCommand } from "./use-hud";
import "./friend-screen.scss";

/** The picture as the main window passes it on, see call-watch.ts. */
const useFriendScreen = (key: string, target: ScreenWindow) => {
  const [track, setTrack] = useState<MediaStreamTrack | null>(null);
  useEffect(() => {
    const link = openLink(
      { key, kind: "screen", offers: false },
      {
        local: true,
        send: (signal) =>
          sendCallCommand({ type: "watch_signal", window: target, signal }),
        onTrack: setTrack,
      }
    );
    const unsubscribe = window.electron.onScreenSignal((signal) => {
      if (signal.key === key) link.receive(signal);
    });
    sendCallCommand({ type: "watch", window: target, key });
    return () => {
      unsubscribe();
      link.close();
      setTrack(null);
      sendCallCommand({ type: "unwatch", window: target, key });
    };
  }, [key, target]);
  return track;
};

function Picture({
  track,
  label,
}: Readonly<{ track: MediaStreamTrack; label: string }>) {
  const ref = usePlayer<HTMLVideoElement>(track);
  return <video ref={ref} aria-label={label} muted playsInline />;
}

/** A friend's shared screen, fitted whole into its box. Its sound comes from the main window. */
export function FriendScreen({
  screen,
  target,
}: Readonly<{ screen: CallScreen; target: ScreenWindow }>) {
  const { t } = useTranslation("messapp");
  const track = useFriendScreen(screen.key, target);
  return (
    <div className="friend-screen">
      {track && (
        <Picture
          track={track}
          label={t("call_screen_of", { name: screen.name })}
        />
      )}
    </div>
  );
}
