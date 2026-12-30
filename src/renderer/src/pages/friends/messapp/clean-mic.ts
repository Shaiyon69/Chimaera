import { logger } from "@renderer/logger";

/** A slow phone needs a moment to load the model. */
const LOAD_MS = 10_000;

export interface NoiseModel {
  /** The caller may give the memory away, so each call needs its own. */
  load: () => Promise<ArrayBuffer>;
  worklet: string;
}

const packedModel: NoiseModel = {
  load: async () => {
    const response = await fetch("/noise.wasm");
    if (!response.ok) throw new Error(`No noise model: ${response.status}`);
    return response.arrayBuffer();
  },
  worklet: "/noise-worklet.js",
};

/** Runs a microphone through the noise model (native/noise). The result stops the microphone with it. */
export const cleanMic = async (
  openMic: () => Promise<MediaStreamTrack>,
  model = packedModel
) => {
  const context = new AudioContext({ sampleRate: 48_000 });
  let mic: MediaStreamTrack | undefined;
  try {
    const [wasm] = await Promise.all([
      model.load(),
      context.audioWorklet.addModule(model.worklet),
    ]);
    const node = new AudioWorkletNode(context, "noise-reduction", {
      channelCount: 1,
      channelCountMode: "explicit",
      outputChannelCount: [1],
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The noise model took too long")),
        LOAD_MS
      );
      node.port.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.type === "ready") return resolve();
        logger.warn("Noise reduction stopped", data.reason);
        // Does nothing once it had started; the voice then goes on uncleaned.
        reject(new Error(data.reason));
      };
      node.port.postMessage(wasm, [wasm]);
    });

    mic = await openMic();
    const raw = mic;
    const out = context.createMediaStreamDestination();
    out.channelCount = 1;
    context.createMediaStreamSource(new MediaStream([raw])).connect(node);
    node.connect(out);
    void context.resume();
    const [track] = out.stream.getAudioTracks();
    raw.addEventListener("ended", () =>
      track.dispatchEvent(new Event("ended"))
    );
    const stop = track.stop.bind(track);
    track.stop = () => {
      stop();
      raw.stop();
      if (context.state !== "closed") void context.close();
    };
    return track;
  } catch (err) {
    mic?.stop();
    void context.close();
    throw err;
  }
};
