import { useCallback, useEffect, useRef, useState } from "react";

import { RECORDING_TYPES, voiceFileName } from "./messapp/file-kinds-core";

const MAX_SECONDS = 10 * 60;

interface Recording {
  recorder: MediaRecorder;
  stream: MediaStream;
  chunks: Blob[];
  startedAt: number;
}

const release = (stream: MediaStream) =>
  stream.getTracks().forEach((track) => track.stop());

/** Records the microphone. `seconds` is null while nothing records. */
export function useVoiceRecorder() {
  const [seconds, setSeconds] = useState<number | null>(null);
  const recordingRef = useRef<Recording | null>(null);
  // Goes up when a start is given up, so a late answer to the permission question is dropped.
  const attemptRef = useRef(0);

  const cancel = useCallback(() => {
    attemptRef.current++;
    const recording = recordingRef.current;
    recordingRef.current = null;
    setSeconds(null);
    if (!recording) return;
    if (recording.recorder.state !== "inactive") recording.recorder.stop();
    release(recording.stream);
  }, []);

  // Leaving the chat drops the recording and frees the microphone.
  useEffect(() => cancel, [cancel]);

  /** Throws a `NotAllowedError` when the microphone is refused. */
  const start = useCallback(async () => {
    if (recordingRef.current) return;
    const attempt = ++attemptRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (attempt !== attemptRef.current) {
      release(stream);
      return;
    }
    try {
      const mimeType = RECORDING_TYPES.find((type) =>
        MediaRecorder.isTypeSupported(type)
      );
      const recorder = new MediaRecorder(stream, {
        mimeType,
        // Clear speech in Opus; the default is four times larger to send.
        audioBitsPerSecond: 32000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.start();
      const startedAt = Date.now();
      recordingRef.current = { recorder, stream, chunks, startedAt };
      setSeconds(0);
    } catch (err) {
      release(stream);
      throw err;
    }
  }, []);

  const recording = seconds !== null;
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => {
      const current = recordingRef.current;
      if (!current) return;
      const passed = (Date.now() - current.startedAt) / 1000;
      setSeconds(Math.min(passed, MAX_SECONDS));
      // Stops at the limit and waits there for send or discard.
      if (passed >= MAX_SECONDS && current.recorder.state === "recording") {
        current.recorder.stop();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  /** Ends the recording; null when it caught nothing or was discarded meanwhile. */
  const finish = useCallback(async (): Promise<File | null> => {
    const current = recordingRef.current;
    if (!current) return null;
    recordingRef.current = null;
    const attempt = attemptRef.current;
    const { recorder, stream, chunks, startedAt } = current;
    if (recorder.state !== "inactive") {
      await new Promise((resolve) => {
        recorder.addEventListener("stop", resolve, { once: true });
        recorder.stop();
      });
    }
    release(stream);
    if (attempt !== attemptRef.current) return null;
    setSeconds(null);
    if (!chunks.length) return null;

    const type = recorder.mimeType || chunks[0].type;
    const length = Math.min((Date.now() - startedAt) / 1000, MAX_SECONDS);
    return new File(chunks, voiceFileName(length, type), { type });
  }, []);

  return { seconds, start, finish, cancel };
}
