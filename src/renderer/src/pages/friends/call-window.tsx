import {
  useCallback,
  useEffect,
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

import { isMobile } from "@renderer/helpers";
import { useToast } from "@renderer/hooks";
import { logger } from "@renderer/logger";

import type { MessappProfile } from "./messapp/api";
import { callTime } from "./messapp/call-core";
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
  type CallState,
} from "./messapp/call-session";
import { playCalling, playRing } from "./messapp/chat-sounds";
import { shownName } from "./messapp/profile-merge";
import { usePlayer } from "./messapp/use-player";
import { usePeople } from "./messapp/use-people";
import { PersonAvatar } from "./person-avatar";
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

/**
 * Says when my shared screen has no picture. WebKitGTK takes only linear buffers, and niri on
 * AMD offers none: the share looks on but stays black.
 */
function ScreenCheck({
  tile,
}: Readonly<{ tile: RefObject<HTMLLIElement | null> }>) {
  const { t } = useTranslation("messapp");
  const [blank, setBlank] = useState(false);
  useEffect(() => {
    const timer = setInterval(
      () => setBlank(!tile.current?.querySelector("video")?.videoWidth),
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
  /** Pressed in: the thing it names is not as usual. */
  on?: boolean;
  danger?: boolean;
  onClick: () => unknown;
  children: ReactNode;
}

function Control({
  label,
  on,
  danger,
  onClick,
  children,
}: Readonly<ControlProps>) {
  return (
    <button
      type="button"
      className={`call__control ${on ? "call__control--on" : ""} ${danger ? "call__control--leave" : ""}`}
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
      on={muted}
      onClick={toggleMute}
    >
      {muted ? <MicOff size={20} /> : <Mic size={20} />}
    </Control>
  );
};

const LeaveControl = () => {
  const { t } = useTranslation("messapp");
  return (
    <Control label={t("call_leave")} danger onClick={leaveCall}>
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
        on={call.deafened}
        onClick={toggleDeafen}
      >
        {call.deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}
      </Control>
      <Control
        label={t(tracks.camera ? "call_camera_off" : "call_camera_on")}
        on={Boolean(tracks.camera)}
        onClick={toggleCamera}
      >
        {tracks.camera ? <Video size={20} /> : <VideoOff size={20} />}
      </Control>
      {isMobile && tracks.camera && (
        <Control label={t("call_flip_camera")} onClick={flipCamera}>
          <SwitchCamera size={20} />
        </Control>
      )}
      {canShareScreen() && (
        <Control
          label={t(tracks.screen ? "call_screen_off" : "call_screen_on")}
          on={Boolean(tracks.screen)}
          onClick={toggleScreen}
        >
          {tracks.screen ? <MonitorOff size={20} /> : <MonitorUp size={20} />}
        </Control>
      )}
      <Control
        label={t(call.reducesNoise ? "call_noise_off" : "call_noise_on")}
        on={call.reducesNoise}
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
  media?: CallMedia;
  mine: boolean;
  muted: boolean;
  speaking: boolean;
  /** Left out where there is nothing to hear. */
  volume?: number;
  onVolume: (volume: number) => void;
}

function Tile({
  name,
  profile,
  media,
  mine,
  muted,
  speaking,
  volume,
  onVolume,
}: Readonly<TileProps>) {
  const { t } = useTranslation("messapp");
  const ref = useRef<HTMLLIElement>(null);
  const isScreen = media?.kind === "screen";
  return (
    <li
      ref={ref}
      className={`call__tile ${isScreen ? "call__tile--screen" : ""} ${speaking && !isScreen ? "call__tile--speaking" : ""}`}
    >
      {media ? (
        <Picture
          track={media.track}
          mirrored={
            mine &&
            !isScreen &&
            media.track.getSettings().facingMode !== "environment"
          }
        />
      ) : (
        <PersonAvatar profile={profile} large />
      )}
      {isScreen && mine && <ScreenCheck tile={ref} />}
      <span className="call__name">
        {muted && !isScreen && (
          <MicOff size={14} role="img" aria-label={t("call_is_muted")} />
        )}
        <span>{isScreen ? t("call_screen_of", { name }) : name}</span>
      </span>
      {volume !== undefined && !isMobile && (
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

function ActiveCall({ call }: Readonly<{ call: CallState }>) {
  const { t } = useTranslation("messapp");
  const { place, me, peers, media, speaking, deafened } = call;
  // A voice channel is joined to talk while doing something else.
  const [expanded, setExpanded] = useState(place.kind !== "channel");
  const [volumes, setVolumes] = useState<Record<string, number>>({});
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
  const tilesOf = (kind: "screen" | "camera") =>
    everyone.flatMap((peer) => {
      const mine = peer === me;
      const item = media.find((m) => m.peerId === peer.id && m.kind === kind);
      if (kind === "screen" && !item) return [];
      const profile = people.get(peer.profileId) ?? {
        ...place.profile,
        id: peer.profileId,
        username: "?",
        display_name: null,
        avatar_url: null,
      };
      return [
        <Tile
          key={`${peer.id}/${kind}`}
          name={mine ? t("call_you") : shownName(profile)}
          profile={profile}
          media={item}
          mine={mine}
          muted={peer.muted}
          speaking={speaking.includes(peer.id)}
          volume={
            mine || kind === "screen" ? undefined : volumeOf(peer.profileId)
          }
          onVolume={(volume) =>
            setVolumes((all) => ({ ...all, [peer.profileId]: volume }))
          }
        />,
      ];
    });

  if (!expanded) {
    const talking = peers.some((peer) => speaking.includes(peer.id));
    return (
      <section
        className="call call--mini"
        aria-label={t("call_with", { title: place.title })}
      >
        {sounds}
        <button
          type="button"
          className="call__summary"
          aria-label={t("call_expand")}
          title={t("call_expand")}
          onClick={() => setExpanded(true)}
        >
          <span
            className={`call__picture ${talking ? "call__picture--speaking" : ""}`}
          >
            <PersonAvatar profile={place.profile} />
          </span>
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
      </section>
    );
  }

  const screens = tilesOf("screen");
  const faces = tilesOf("camera");
  const columns = Math.ceil(Math.sqrt(faces.length));
  return (
    <section
      className={`call call--open ${screens.length ? "call--sharing" : ""}`}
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
      {screens.length > 0 && <ul className="call__screens">{screens}</ul>}
      <ul
        className="call__faces"
        style={
          {
            "--columns": columns,
            "--rows": Math.ceil(faces.length / columns),
          } as CSSProperties
        }
      >
        {faces}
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
      if (!(isMobile && document.hidden)) playRing();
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
    (notice: string) => showWarningToast(t(notice)),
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
