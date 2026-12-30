import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AudioLines,
  HeadphoneOff,
  Headphones,
  Maximize,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
} from "lucide-react";

import { isAndroidApp, isTouch } from "@renderer/device";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import type { MessappProfile } from "./messapp/api";
import { callTime } from "./messapp/call-core";
import { fitTiles, tallColumns } from "./messapp/call-grid-core";
import { canShareScreen } from "./messapp/call-media";
import { useCallBridge } from "./messapp/call-bridge";
import { useIncomingCall, type IncomingCall } from "./messapp/call-ring";
import {
  flipCamera,
  joinCall,
  leaveCall,
  onCallNotice,
  toggleCamera,
  toggleDeafen,
  toggleMute,
  toggleNoise,
  toggleScreen,
  useCall,
  type CallMedia,
  type CallNotice,
  type CallState,
} from "./messapp/call-session";
import { playCalling, playRing } from "./messapp/chat-sounds";
import { shownName } from "./messapp/profile-merge";
import { usePlayer } from "./messapp/use-player";
import { usePeople } from "./messapp/use-people";
import { tintFor } from "../library/library-game-row";
import { PersonAvatar } from "./person-avatar";
import { useCornerDrag } from "./use-corner-drag";
// The pictures' styles.
import "./friends.scss";
import "./call-window.scss";

const RING_SOUND_MS = 3000;

function Sound({
  track,
  volume,
  muted,
}: Readonly<{ track: MediaStreamTrack; volume: number; muted: boolean }>) {
  const ref = usePlayer<HTMLAudioElement>(track);
  useEffect(() => {
    if (ref.current) ref.current.volume = volume;
  }, [ref, volume]);
  // eslint-disable-next-line jsx-a11y/media-has-caption -- a live voice has no captions
  return <audio ref={ref} muted={muted} />;
}

function Picture({
  track,
  mirrored,
}: Readonly<{ track: MediaStreamTrack; mirrored: boolean }>) {
  const ref = usePlayer<HTMLVideoElement>(track);
  return (
    <video
      ref={ref}
      muted
      playsInline
      className={mirrored ? "call__video call__video--mirrored" : "call__video"}
    />
  );
}

const NO_PICTURE_MS = 4000;

/** Whether nothing but black is in the picture; what has no picture yet counts too. */
const isBlack = (video?: HTMLVideoElement | null) => {
  if (!video?.videoWidth) return true;
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 18;
  const context = canvas.getContext("2d");
  if (!context) return false;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return data.every((value, i) => i % 4 === 3 || value < 4);
};

/**
 * Says when my shared screen has no picture: niri's "Dynamic Cast Target" has none until a window
 * is set, and the webview's own share on Linux can look on but stay black (see linux_share.rs).
 */
function ScreenCheck({
  tile,
}: Readonly<{ tile: RefObject<HTMLLIElement | null> }>) {
  const { t } = useTranslation("messapp");
  const [blank, setBlank] = useState(false);
  useEffect(() => {
    const timer = setInterval(
      () => setBlank(isBlack(tile.current?.querySelector("video"))),
      NO_PICTURE_MS
    );
    return () => clearInterval(timer);
  }, [tile]);
  return (
    <p className="call__blank" role="status">
      {blank && t("call_screen_blank")}
    </p>
  );
}

/** "Ringing…", or how long the call has lasted. */
function CallStatus({ call }: Readonly<{ call: CallState }>) {
  const { t } = useTranslation("messapp");
  const [now, setNow] = useState(Date.now);
  const { startedAt, phase, peers } = call;
  useEffect(() => {
    if (startedAt === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (phase !== "on") {
    return <>{t(phase === "ringing" ? "call_ringing" : "call_joining")}</>;
  }
  if (startedAt === null || !peers.length) return <>{t("call_alone")}</>;
  return <>{callTime((now - startedAt) / 1000)}</>;
}

interface ControlProps {
  label: string;
  /** Green: others get this from me. Red: I closed it. Blue: a setting is on. */
  tone?: "live" | "off" | "on" | "leave";
  onClick: () => unknown;
  children: ReactNode;
}

function Control({ label, tone, onClick, children }: Readonly<ControlProps>) {
  return (
    <button
      type="button"
      className={`call__control ${tone ? `call__control--${tone}` : ""}`}
      aria-label={label}
      title={label}
      onClick={() => void onClick()}
    >
      {children}
    </button>
  );
}

const MuteControl = ({ muted }: Readonly<{ muted: boolean }>) => {
  const { t } = useTranslation("messapp");
  return (
    <Control
      label={t(muted ? "call_unmute" : "call_mute")}
      tone={muted ? "off" : undefined}
      onClick={toggleMute}
    >
      {muted ? <MicOff size={20} /> : <Mic size={20} />}
    </Control>
  );
};

const LeaveControl = () => {
  const { t } = useTranslation("messapp");
  return (
    <Control label={t("call_leave")} tone="leave" onClick={leaveCall}>
      <PhoneOff size={20} />
    </Control>
  );
};

function Controls({ call }: Readonly<{ call: CallState }>) {
  const { t } = useTranslation("messapp");
  const { tracks, muted } = call.me;
  return (
    <div
      className="call__controls"
      role="group"
      aria-label={t("call_controls")}
    >
      <MuteControl muted={muted} />
      <Control
        label={t(call.deafened ? "call_undeafen" : "call_deafen")}
        tone={call.deafened ? "off" : undefined}
        onClick={toggleDeafen}
      >
        {call.deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}
      </Control>
      <Control
        label={t(tracks.camera ? "call_camera_off" : "call_camera_on")}
        tone={tracks.camera ? "live" : undefined}
        onClick={toggleCamera}
      >
        {tracks.camera ? <Video size={20} /> : <VideoOff size={20} />}
      </Control>
      {isTouch && tracks.camera && (
        <Control label={t("call_flip_camera")} onClick={flipCamera}>
          <SwitchCamera size={20} />
        </Control>
      )}
      {canShareScreen() && (
        <Control
          label={t(tracks.screen ? "call_screen_off" : "call_screen_on")}
          tone={tracks.screen ? "live" : undefined}
          onClick={() => toggleScreen(t("call_sharing_screen"))}
        >
          {tracks.screen ? <MonitorOff size={20} /> : <MonitorUp size={20} />}
        </Control>
      )}
      <Control
        label={t(call.reducesNoise ? "call_noise_off" : "call_noise_on")}
        tone={call.reducesNoise ? "on" : undefined}
        onClick={toggleNoise}
      >
        <AudioLines size={20} />
      </Control>
      <LeaveControl />
    </div>
  );
}

interface TileProps {
  name: string;
  profile: MessappProfile;
  /** Their screen, or else their camera. */
  media?: CallMedia;
  /** Their camera, while the screen has the tile. */
  inset?: CallMedia;
  mine: boolean;
  muted: boolean;
  speaking: boolean;
  /** Left out where there is nothing to hear. */
  volume?: number;
  onVolume: (volume: number) => void;
  focused: boolean;
  /** Its place in the stage, where that is not the next free one. */
  column?: CSSProperties["gridColumn"];
  /** Left out where it is the only tile. */
  onFocus?: () => void;
}

function Tile({
  name,
  profile,
  media,
  inset,
  mine,
  muted,
  speaking,
  volume,
  onVolume,
  focused,
  column,
  onFocus,
}: Readonly<TileProps>) {
  const { t } = useTranslation("messapp");
  const ref = useRef<HTMLLIElement>(null);
  const isScreen = media?.kind === "screen";
  const title = isScreen ? t("call_screen_of", { name }) : name;
  const isMirrored = ({ kind, track }: CallMedia) =>
    mine &&
    kind === "camera" &&
    track.getSettings().facingMode !== "environment";
  const focusLabel = focused
    ? t("call_unfocus")
    : t("call_focus", { name: title });
  return (
    <li
      ref={ref}
      className={`call__tile ${isScreen ? "call__tile--screen" : ""} ${speaking ? "call__tile--speaking" : ""} ${focused ? "call__tile--focused" : ""}`}
      style={
        {
          "--tint": tintFor(shownName(profile))[0],
          gridColumn: column,
        } as CSSProperties
      }
    >
      {media ? (
        <Picture track={media.track} mirrored={isMirrored(media)} />
      ) : (
        <PersonAvatar profile={profile} large />
      )}
      {inset && (
        <div className="call__inset">
          <Picture track={inset.track} mirrored={isMirrored(inset)} />
        </div>
      )}
      {onFocus && (
        <button
          type="button"
          className="call__focus"
          aria-label={focusLabel}
          title={focusLabel}
          onClick={onFocus}
        />
      )}
      {isScreen && mine && <ScreenCheck tile={ref} />}
      <span className="call__name">
        {muted && (
          <MicOff size={14} role="img" aria-label={t("call_is_muted")} />
        )}
        <span>{title}</span>
      </span>
      {volume !== undefined && !isTouch && (
        <label className="call__volume">
          <Volume2 size={14} aria-hidden="true" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            aria-label={t("call_volume", { name })}
            onChange={(event) => onVolume(Number(event.target.value))}
          />
        </label>
      )}
      {isScreen && !mine && (
        <button
          type="button"
          className="call__full"
          aria-label={t("call_full_screen")}
          title={t("call_full_screen")}
          onClick={() =>
            void ref.current
              ?.requestFullscreen()
              .catch((err) => logger.warn("Failed to fill the screen", err))
          }
        >
          <Maximize size={16} />
        </button>
      )}
    </li>
  );
}

/** The size of the room the tiles have. */
const useStage = (shown: boolean) => {
  const ref = useRef<HTMLUListElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!shown || !stage) return;
    const measure = () =>
      setSize({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [shown]);
  return { ref, ...size };
};

function ActiveCall({ call }: Readonly<{ call: CallState }>) {
  const { t } = useTranslation("messapp");
  const { place, me, peers, media, speaking, deafened } = call;
  // A voice channel is joined to talk while doing something else.
  const [expanded, setExpanded] = useState(place.kind !== "channel");
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  // What I pressed; a new shared screen comes before it.
  const [chosen, setChosen] = useState<{
    key: string | null;
    screen?: string;
  } | null>(null);
  const stage = useStage(expanded);
  const drag = useCornerDrag("bottom-left");
  const people = usePeople([me, ...peers].map((peer) => peer.profileId));

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) {
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expanded]);

  const ringing = call.phase === "ringing";
  useEffect(() => {
    if (!ringing) return;
    playCalling();
    const timer = setInterval(playCalling, RING_SOUND_MS);
    return () => clearInterval(timer);
  }, [ringing]);

  const volumeOf = (profileId: string) => volumes[profileId] ?? 1;
  const sounds = peers.flatMap((peer) =>
    media
      .filter(
        ({ peerId, kind }) =>
          peerId === peer.id && (kind === "mic" || kind === "screen_audio")
      )
      .map(({ key, track }) => (
        <Sound
          key={key}
          track={track}
          muted={deafened}
          volume={volumeOf(peer.profileId)}
        />
      ))
  );

  const everyone = [me, ...peers];
  const tiles = everyone.map((peer) => {
    const of = (kind: CallMedia["kind"]) =>
      media.find((m) => m.peerId === peer.id && m.kind === kind);
    const screen = of("screen");
    const camera = of("camera");
    return {
      key: peer.id,
      peer,
      screen,
      item: screen ?? camera,
      inset: screen && camera,
    };
  });
  // A friend's shared screen takes the stage by itself; my own only when I press it.
  const shared = tiles.find((t) => t.screen && t.peer !== me);
  const screen = shared?.screen?.key;
  const wanted = chosen?.screen === screen && chosen ? chosen.key : shared?.key;
  const focused =
    tiles.length > 1 ? tiles.find(({ key }) => key === wanted)?.key : undefined;
  const small = tiles.filter(({ key }) => key !== focused);

  // The minimized call shows one friend: whose tile has the stage, or who speaks. In a silence it
  // stays with the last one.
  const lastRef = useRef<string>();
  const watchable = tiles.filter((t) => t.peer !== me && t.item);
  const last = watchable.find(({ key }) => key === lastRef.current);
  const preview =
    watchable.find(({ key }) => key === focused) ??
    [...(last ? [last] : []), ...watchable].find(({ key }) =>
      speaking.includes(key)
    ) ??
    last ??
    watchable[0];
  useEffect(() => {
    lastRef.current = preview?.key;
  }, [preview?.key]);

  if (!expanded) {
    const talking = peers.some((peer) => speaking.includes(peer.id));
    return (
      // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the box is dragged; its buttons do the rest, and arrow keys on them move it
      <section
        className={`call call--mini ${preview ? "call--preview" : ""}`}
        aria-label={t("call_with", { title: place.title })}
        {...drag}
      >
        {sounds}
        {preview?.item && (
          // The button below does the same for the keyboard.
          <button
            type="button"
            className={`call__preview call__preview--${preview.item.kind} ${speaking.includes(preview.key) ? "call__preview--speaking" : ""}`}
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => setExpanded(true)}
          >
            <Picture track={preview.item.track} mirrored={false} />
          </button>
        )}
        <div className="call__bar">
          <button
            type="button"
            className="call__summary"
            aria-label={t("call_expand")}
            title={t("call_expand")}
            onClick={() => setExpanded(true)}
          >
            {!preview && (
              <span
                className={`call__picture ${talking ? "call__picture--speaking" : ""}`}
              >
                <PersonAvatar profile={place.profile} />
              </span>
            )}
            <span className="call__about">
              <strong>{place.title}</strong>
              <span>
                <CallStatus call={call} />
              </span>
            </span>
            <Maximize2 size={16} />
          </button>
          <MuteControl muted={me.muted} />
          <LeaveControl />
        </div>
      </section>
    );
  }

  const size = fitTiles(tiles.length, stage.width, stage.height);
  const isTall = stage.height > stage.width;
  const hasScreen = tiles.some((t) => t.key === focused && t.screen);
  // On a phone a screen is as wide as the stage, so the people get the room below it.
  const fills = isTall && (!focused || hasScreen);
  const columns = tallColumns(small.length);
  const columnOf = (tile: (typeof tiles)[number]) => {
    const index = small.indexOf(tile);
    if (index < 0) return undefined;
    // The first column only centers the small tiles.
    if (!fills) return focused ? index + 2 : undefined;
    const isAlone = index === small.length - 1 && index % columns === 0;
    return isAlone ? "1 / -1" : undefined;
  };
  return (
    <section
      className="call call--open"
      aria-label={t("call_with", { title: place.title })}
    >
      {sounds}
      <header className="call__header">
        <span className="call__about">
          <strong>{place.title}</strong>
          <span role="status">
            <CallStatus call={call} />
          </span>
        </span>
        <Control label={t("call_minimize")} onClick={() => setExpanded(false)}>
          <Minimize2 size={18} />
        </Control>
      </header>
      <ul
        ref={stage.ref}
        className={`call__stage ${fills ? "call__stage--tall" : ""} ${focused && !fills ? "call__stage--focused" : ""}`}
        style={
          {
            "--stage-width": `${stage.width}px`,
            "--stage-height": `${stage.height}px`,
            "--tile-width": `${size.width}px`,
            "--tile-height": `${size.height}px`,
            "--small": small.length,
            "--columns": columns,
          } as CSSProperties
        }
      >
        {tiles.map((tile) => {
          const { key, peer, item, inset } = tile;
          const mine = peer === me;
          const profile = people.get(peer.profileId) ?? {
            ...place.profile,
            id: peer.profileId,
            username: "?",
            display_name: null,
            avatar_url: null,
          };
          return (
            <Tile
              key={key}
              name={mine ? t("call_you") : shownName(profile)}
              profile={profile}
              media={item}
              inset={inset}
              mine={mine}
              muted={peer.muted}
              speaking={speaking.includes(peer.id)}
              volume={mine ? undefined : volumeOf(peer.profileId)}
              onVolume={(volume) =>
                setVolumes((all) => ({ ...all, [peer.profileId]: volume }))
              }
              focused={key === focused}
              column={columnOf(tile)}
              onFocus={
                tiles.length > 1
                  ? () =>
                      setChosen({ key: key === focused ? null : key, screen })
                  : undefined
              }
            />
          );
        })}
      </ul>
      <Controls call={call} />
    </section>
  );
}

function IncomingCard({
  incoming: { place, caller, ring },
  onAnswer,
  onDecline,
}: Readonly<{
  incoming: IncomingCall;
  onAnswer: (video: boolean) => void;
  onDecline: () => void;
}>) {
  const { t } = useTranslation("messapp");
  useEffect(() => {
    const sound = () => {
      // The phone's own notification rings in the background.
      if (!(isAndroidApp && document.hidden)) playRing();
    };
    sound();
    const timer = setInterval(sound, RING_SOUND_MS);
    return () => clearInterval(timer);
  }, []);
  const what = t(ring.video ? "calls_you_video" : "calls_you");
  return (
    <section
      className="call call--incoming"
      role="alertdialog"
      aria-label={`${caller}, ${what}`}
    >
      <PersonAvatar profile={place.profile} large />
      <span className="call__about">
        <strong>{caller}</strong>
        <span>{what}</span>
        {place.kind === "group" && <span>{place.title}</span>}
      </span>
      <div className="call__choices">
        <button type="button" className="call__choice" onClick={onDecline}>
          <PhoneOff size={18} />
          {t("call_decline")}
        </button>
        {ring.video && (
          <button
            type="button"
            className="call__choice"
            onClick={() => onAnswer(false)}
          >
            <Phone size={18} />
            {t("call_answer_voice")}
          </button>
        )}
        <button
          type="button"
          className="call__choice call__choice--answer"
          onClick={() => onAnswer(ring.video)}
        >
          {ring.video ? <Video size={18} /> : <Phone size={18} />}
          {t("call_answer")}
        </button>
      </div>
    </section>
  );
}

const HOW_TO_FIX: Partial<Record<CallNotice, string>> = {
  call_mic_refused: "call_mic_refused_hint",
  call_mic_missing: "call_mic_missing_hint",
  call_camera_refused: "call_camera_refused_hint",
};
/** Long enough to read. */
const HOW_TO_FIX_MS = 10_000;

/** The call I am in and the one ringing, above every page. */
export function CallWindow({ userId }: Readonly<{ userId: string | null }>) {
  const { t } = useTranslation("messapp");
  const { showWarningToast } = useToast();
  const call = useCall();
  const { incoming, close } = useIncomingCall(userId);

  const answer = (video: boolean) => {
    if (!incoming || !userId) return;
    close(false);
    void joinCall(incoming.place, userId, video, true);
  };
  const decline = () => close(true);
  // "Answer" was pressed on the phone's notification, before this page knew the call.
  useEffect(() => {
    if (incoming?.answered) answer(incoming.ring.video);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per call; `answer` is new each render
  }, [incoming]);
  useCallBridge({
    userId,
    call,
    incoming,
    onAnswer: answer,
    onDecline: decline,
  });

  // Signing out ends the call of the account that left.
  useEffect(() => leaveCall, [userId]);

  const say = useCallback(
    (notice: CallNotice) => {
      const how = HOW_TO_FIX[notice];
      if (how) showWarningToast(t(notice), t(how), HOW_TO_FIX_MS);
      else showWarningToast(t(notice));
    },
    [showWarningToast, t]
  );
  useEffect(() => onCallNotice(say), [say]);

  return (
    <>
      {/* Not my id in the call: a dropped connection gives me a new one. */}
      {call && <ActiveCall key={call.place.topic} call={call} />}
      {incoming && userId && (
        <IncomingCard
          key={incoming.ring.id}
          incoming={incoming}
          onDecline={decline}
          onAnswer={answer}
        />
      )}
    </>
  );
}
