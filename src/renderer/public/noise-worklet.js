/* global sampleRate */
// Cleans the microphone in calls with native/noise. messapp/clean-mic.ts opens it.

/** 10 ms at 48 kHz, the only size the model takes. */
const FRAME = 480;
/** Slower than this share of real time over a second, and the voice would break up. */
const MAX_LOAD = 0.8;

class NoiseReduction extends AudioWorkletProcessor {
  constructor() {
    super();
    this.waiting = new Float32Array(FRAME);
    this.done = new Float32Array(FRAME);
    this.at = 0;
    this.frames = 0;
    this.spent = 0;
    this.clean = null;
    this.port.onmessage = ({ data }) => {
      try {
        this.load(data);
        this.port.postMessage({ type: "ready" });
      } catch (err) {
        this.fail(String(err));
      }
    };
  }

  load(wasm) {
    if (sampleRate !== 48_000) throw new Error(`Runs at ${sampleRate} Hz`);
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm));
    const cleaner = exports.create();
    if (!cleaner) throw new Error("The model did not load");
    const at = exports.samples(cleaner);
    this.clean = (frame) => {
      // A new view each time: the memory moves when it grows.
      new Float32Array(exports.memory.buffer, at, FRAME).set(frame);
      if (!exports.clean(cleaner)) throw new Error("The model failed");
      frame.set(new Float32Array(exports.memory.buffer, at, FRAME));
    };
  }

  /** The voice goes on as it is. */
  fail(reason) {
    this.clean = null;
    this.port.postMessage({ type: "failed", reason });
  }

  cleanFrame(frame) {
    if (!this.clean) return;
    const start = Date.now();
    try {
      this.clean(frame);
    } catch (err) {
      return this.fail(String(err));
    }
    this.spent += Date.now() - start;
    if (++this.frames < 100) return;
    if (this.spent > this.frames * 10 * MAX_LOAD) this.fail("Too slow");
    this.frames = 0;
    this.spent = 0;
  }

  process([[input]], [[output]]) {
    for (let i = 0; i < output.length; i++) {
      output[i] = this.done[this.at];
      this.waiting[this.at] = input ? input[i] : 0;
      if (++this.at < FRAME) continue;
      this.at = 0;
      this.cleanFrame(this.waiting);
      [this.waiting, this.done] = [this.done, this.waiting];
    }
    return true;
  }
}

registerProcessor("noise-reduction", NoiseReduction);
