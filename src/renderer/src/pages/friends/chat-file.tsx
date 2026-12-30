import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PauseIcon, PlayIcon, SyncIcon } from "@primer/octicons-react";

import { formatBytes } from "@shared";
import type { MessageAttachment } from "./messapp/attachments";
import {
  clock,
  fileKind,
  voiceSeconds,
  waveBars,
} from "./messapp/file-kinds-core";
import { FilePercent } from "./file-percent";
import { FileTypeIcon } from "./file-type-icon";
import { type LoadChatFile, useChatFile, useNear } from "./use-chat-file";

// Clips up to this size load by themselves, to show their first frame.
const PRELOAD_VIDEO_BYTES = 4 * 1024 * 1024;

interface ChatFileProps {
  attachment: MessageAttachment;
  mine: boolean;
  load: LoadChatFile;
  /** Opens a plain file in the viewer. */
  onOpen: (attachment: MessageAttachment, mine: boolean) => void;
}

function VideoFile({ attachment, mine, load }: Readonly<ChatFileProps>) {
  const { t } = useTranslation("messapp");
  const frameRef = useRef<HTMLButtonElement>(null);
  const [pressed, setPressed] = useState(false);
  const near = useNear(frameRef);
  const small = attachment.file_size <= PRELOAD_VIDEO_BYTES;
  const { url, failed, loading, retry } = useChatFile(
    attachment,
    mine,
    load,
    pressed || (near && small)
  );

  if (url) {
    return (
      // A friend's own clip comes without captions.
      // eslint-disable-next-line jsx-a11y/media-has-caption
      <video
        className="friends__video"
        // Android draws nothing before play unless it is told which frame.
        src={pressed ? url : `${url}#t=0.1`}
        controls
        autoPlay={pressed}
        preload="metadata"
        playsInline
        aria-label={attachment.file_name}
      />
    );
  }

  const busy = pressed && loading;
  return (
    <button
      ref={frameRef}
      type="button"
      className="friends__file"
      aria-label={t("play_video", { name: attachment.file_name })}
      aria-busy={busy}
      onClick={() => {
        setPressed(true);
        if (failed) retry();
      }}
    >
      <span className="friends__file-icon">
        {busy ? (
          <SyncIcon size={16} className="friends__spin" />
        ) : (
          <PlayIcon size={16} />
        )}
      </span>
      <span className="friends__file-text">
        <span className="friends__file-name">{attachment.file_name}</span>
        <span role={failed ? "alert" : undefined}>
          {failed ? t("file_unavailable") : formatBytes(attachment.file_size)}
          {busy && <FilePercent size={attachment.file_size} />}
        </span>
      </span>
    </button>
  );
}

// One voice message plays at a time.
let playing: HTMLAudioElement | null = null;

function VoiceMessage({ attachment, mine, load }: Readonly<ChatFileProps>) {
  const { t } = useTranslation("messapp");
  const frameRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [pressed, setPressed] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [at, setAt] = useState(0);
  // Loaded before it is asked for, so play starts at once.
  const near = useNear(frameRef);
  const { url, failed, loading, retry } = useChatFile(
    attachment,
    mine,
    load,
    near || pressed
  );
  const length = Math.max(1, voiceSeconds(attachment.file_name));
  const bars = useMemo(() => waveBars(attachment.id), [attachment.id]);
  const busy = pressed && loading;

  const toggle = () => {
    const audio = audioRef.current;
    if (audio) {
      if (audio.paused) void audio.play();
      else audio.pause();
      return;
    }
    // Plays as soon as it is here.
    setPressed(true);
    if (failed) retry();
  };

  const label = isPlaying ? "pause_voice" : failed ? "retry" : "play_voice";
  return (
    <div ref={frameRef} className="friends__voice">
      <button
        type="button"
        className="friends__file-icon"
        aria-label={t(label)}
        aria-busy={busy}
        onClick={toggle}
      >
        {busy || (failed && !loading) ? (
          <SyncIcon size={16} className={busy ? "friends__spin" : undefined} />
        ) : isPlaying ? (
          <PauseIcon size={16} />
        ) : (
          <PlayIcon size={16} />
        )}
      </button>
      {failed ? (
        <span className="friends__file-text" role="alert">
          {t("file_unavailable")}
        </span>
      ) : (
        <span className="friends__wave">
          {bars.map((height, index) => (
            <span
              // The bars are drawn from the id and never change place.
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              className={`friends__wave-bar ${index / bars.length < at / length ? "friends__wave-bar--played" : ""}`}
              style={{ height: `${height}%` }}
            />
          ))}
          <input
            type="range"
            min={0}
            max={length}
            step={1}
            value={Math.min(at, length)}
            disabled={!url}
            aria-label={t("voice_position")}
            aria-valuetext={clock(at)}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (audioRef.current) audioRef.current.currentTime = next;
              setAt(next);
            }}
          />
        </span>
      )}
      <span className="friends__voice-time">{clock(at > 0 ? at : length)}</span>
      {url && (
        // A voice message comes without captions.
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio
          ref={audioRef}
          src={url}
          autoPlay={pressed}
          onPlay={(event) => {
            if (playing !== event.currentTarget) playing?.pause();
            playing = event.currentTarget;
            setIsPlaying(true);
          }}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
          onEnded={(event) => {
            event.currentTarget.currentTime = 0;
            setIsPlaying(false);
            setAt(0);
          }}
        />
      )}
    </div>
  );
}

function PlainFile({ attachment, mine, onOpen }: Readonly<ChatFileProps>) {
  const { t } = useTranslation("messapp");
  return (
    <button
      type="button"
      className="friends__file"
      aria-label={t("open_named", { name: attachment.file_name })}
      onClick={() => onOpen(attachment, mine)}
    >
      <span className="friends__file-icon">
        <FileTypeIcon
          type={attachment.file_type}
          name={attachment.file_name}
          size={20}
        />
      </span>
      <span className="friends__file-text">
        <span className="friends__file-name">{attachment.file_name}</span>
        <span>{formatBytes(attachment.file_size)}</span>
      </span>
    </button>
  );
}

/** A file in the new format: a clip, a voice message, or a file to open. */
export function ChatFile(props: Readonly<ChatFileProps>) {
  const { file_type: type, file_name: name } = props.attachment;
  const kind = fileKind(type, name);
  if (kind === "video") return <VideoFile {...props} />;
  if (kind === "voice") return <VoiceMessage {...props} />;
  return <PlainFile {...props} />;
}
