import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { SwitchCamera, X } from "lucide-react";

import { logger } from "@renderer/logger";
import { openVideo } from "./messapp/call-media";
import { CLIP_TYPES, clock } from "./messapp/file-kinds-core";
import "./camera-capture.scss";

const HOLD_MS = 300;
// At this quality a full clip stays under MAX_FILE_BYTES.
const MAX_SECONDS = 60;
const VIDEO_BITS_PER_SECOND = 5_000_000;
const AUDIO_BITS_PER_SECOND = 128_000;

type Status = "starting" | "ready" | "camera_refused" | "camera_failed";

interface CameraCaptureProps {
  /** False where only photos can be sent. */
  allowVideo: boolean;
  onCapture: (file: File) => void;
  onClose: () => void;
}

const release = (stream: MediaStream | null) =>
  stream?.getTracks().forEach((track) => track.stop());

const bareType = (type: string) => type.split(";", 1)[0];

/** The camera inside the app: tap the circle for a photo, hold it for a video. */
export function CameraCapture({
  allowVideo,
  onCapture,
  onClose,
}: Readonly<CameraCaptureProps>) {
  const { t } = useTranslation("messapp");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const pressedRef = useRef(false);
  const holdRef = useRef<number>(undefined);
  const [status, setStatus] = useState<Status>("starting");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [silent, setSilent] = useState(false);
  const [seconds, setSeconds] = useState<number | null>(null);
  const recording = seconds !== null;

  const latest = useRef({ onCapture, onClose });
  latest.current = { onCapture, onClose };

  useEffect(() => {
    dialogRef.current?.showModal();
    // Android's Back arrives as this key too.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latest.current.onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  useEffect(() => {
    let gone = false;
    let stream: MediaStream | null = null;

    const start = async () => {
      setStatus("starting");
      stream = new MediaStream([
        await openVideo(null, {
          facingMode: facing,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        }),
      ]);
      if (gone) return release(stream);
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      if (allowVideo && !gone) {
        // Asked for on its own, so a refused microphone still leaves photos and silent clips.
        try {
          const sound = await navigator.mediaDevices.getUserMedia({
            audio: true,
          });
          if (gone) return release(sound);
          sound.getTracks().forEach((track) => stream?.addTrack(track));
          setSilent(false);
        } catch (err) {
          logger.warn("Camera has no microphone", err);
          setSilent(true);
        }
      }
      if (!gone) setStatus("ready");
    };

    start().catch((err) => {
      if (gone) return;
      logger.error("Failed to open the camera", err);
      const refused = err instanceof Error && err.name === "NotAllowedError";
      setStatus(refused ? "camera_refused" : "camera_failed");
    });

    return () => {
      gone = true;
      clearTimeout(holdRef.current);
      // Closing mid-clip drops the clip.
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") recorder.stop();
      release(stream);
      streamRef.current = null;
    };
  }, [facing, allowVideo]);

  const stopRecording = useCallback(() => {
    pressedRef.current = false;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  const startRecording = () => {
    const stream = streamRef.current;
    if (!stream) return;
    try {
      const recorder = new MediaRecorder(stream, {
        mimeType: CLIP_TYPES.find((type) =>
          MediaRecorder.isTypeSupported(type)
        ),
        videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onstop = () => {
        if (recorderRef.current !== recorder) return;
        recorderRef.current = null;
        setSeconds(null);
        if (!chunks.length) {
          setStatus("camera_failed");
          return;
        }
        const type = bareType(recorder.mimeType || chunks[0].type);
        const name = `video.${type.slice("video/".length)}`;
        latest.current.onCapture(new File(chunks, name, { type }));
      };
      recorder.start();
      recorderRef.current = recorder;
      setSeconds(0);
    } catch (err) {
      logger.error("Failed to record a video", err);
      pressedRef.current = false;
      setStatus("camera_failed");
    }
  };

  useEffect(() => {
    if (!recording) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const passed = (Date.now() - startedAt) / 1000;
      setSeconds(passed);
      if (passed >= MAX_SECONDS) stopRecording();
    }, 250);
    return () => clearInterval(timer);
  }, [recording, stopRecording]);

  // Android takes the camera away from an app in the background.
  useEffect(() => {
    if (status !== "ready") return;
    const onHide = () => {
      if (!document.hidden) return;
      if (recorderRef.current) stopRecording();
      else latest.current.onClose();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [status, stopRecording]);

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setStatus("camera_failed");
          return;
        }
        latest.current.onCapture(
          new File([blob], "photo.jpg", { type: "image/jpeg" })
        );
      },
      "image/jpeg",
      0.92
    );
  };

  const press = () => {
    if (pressedRef.current || recording) return;
    pressedRef.current = true;
    if (allowVideo)
      holdRef.current = window.setTimeout(startRecording, HOLD_MS);
  };

  const letGo = (cancelled = false) => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    clearTimeout(holdRef.current);
    if (recorderRef.current) stopRecording();
    else if (!cancelled) takePhoto();
  };

  const isPressKey = (event: React.KeyboardEvent) =>
    event.key === "Enter" || event.key === " ";

  const failed = status === "camera_refused" || status === "camera_failed";

  return createPortal(
    <dialog
      ref={dialogRef}
      className="camera"
      aria-label={t("camera")}
      // Escape is handled above, once for the keyboard and Android's Back.
      onCancel={(event) => event.preventDefault()}
    >
      <video
        ref={videoRef}
        className={`camera__view ${facing === "user" ? "camera__view--mirror" : ""}`}
        muted
        playsInline
        aria-hidden="true"
      />

      <div className="camera__bar">
        <button
          type="button"
          className="camera__button"
          aria-label={t("camera_close")}
          onClick={onClose}
        >
          <X size={22} />
        </button>
        {recording && (
          <span className="camera__time" role="timer">
            <span className="camera__dot" aria-hidden="true" />
            {clock(seconds)}
          </span>
        )}
      </div>

      {failed && (
        <p className="camera__error" role="alert">
          {t(status)}
        </p>
      )}

      <div className="camera__controls">
        {!failed && !recording && (
          <p className="camera__hint">
            {t(allowVideo ? "camera_hint" : "camera_hint_photo")}
            {silent && <span>{t("camera_silent")}</span>}
          </p>
        )}
        <button
          type="button"
          className={`camera__shutter ${recording ? "camera__shutter--recording" : ""}`}
          aria-label={t(allowVideo ? "camera_hint" : "camera_hint_photo")}
          disabled={status !== "ready"}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            // Keeps the clip going when the thumb slides off the circle.
            event.currentTarget.setPointerCapture(event.pointerId);
            press();
          }}
          onPointerUp={() => letGo()}
          onPointerCancel={() => letGo(true)}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (!isPressKey(event)) return;
            event.preventDefault();
            if (!event.repeat) press();
          }}
          onKeyUp={(event) => {
            if (!isPressKey(event)) return;
            event.preventDefault();
            letGo();
          }}
          // Screen readers click without a pointer.
          onClick={(event) => {
            if (event.detail === 0) takePhoto();
          }}
        >
          <span className="camera__shutter-core" />
        </button>
        <button
          type="button"
          className="camera__button camera__flip"
          aria-label={t("camera_flip")}
          disabled={status === "starting" || recording}
          onClick={() =>
            setFacing((now) => (now === "user" ? "environment" : "user"))
          }
        >
          <SwitchCamera size={22} />
        </button>
      </div>
    </dialog>,
    document.body
  );
}
