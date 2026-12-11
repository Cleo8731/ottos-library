// The real microphone for the engine (engine.ts): the browser's microphone stream, turned into 16 kHz 16-bit sound by the worklet in
// public/worklets/pcm-capture.js. The audio context lives as long as the page, since making one and loading the worklet cost time on
// every press; each recording makes and removes only its own nodes.
import type { Capture, Frame } from "./engine.ts";

/** The worklet file, by the page's own address (the built page is a file, so a path from the root would not do). */
const WORKLET_URL = (): string => new URL("worklets/pcm-capture.js", document.baseURI).href;

let context: AudioContext | null = null;
let workletLoaded: Promise<void> | null = null;

function audioGraph(): { ctx: AudioContext; loaded: Promise<void> } {
  context ??= new AudioContext({ sampleRate: 16000 });
  const ctx = context;
  workletLoaded ??= ctx.audioWorklet.addModule(WORKLET_URL()).catch((e: unknown) => {
    workletLoaded = null; // a failed load is tried again on the next press
    throw e;
  });
  return { ctx, loaded: workletLoaded };
}

export async function startCapture(onAudio: (frame: Frame) => void, onLevel: (rms: number) => void): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const release = (): void => {
    for (const track of stream.getTracks()) track.stop();
  };
  try {
    const { ctx, loaded } = audioGraph();
    await loaded;
    if (ctx.state === "suspended") await ctx.resume();
    const worklet = new AudioWorkletNode(ctx, "pcm-capture");
    worklet.port.onmessage = (e: MessageEvent<{ type: string; rms?: number; buffer?: Frame }>) => {
      if (e.data.type === "level") onLevel(e.data.rms ?? 0);
      else if (e.data.type === "audio" && e.data.buffer !== undefined) onAudio(e.data.buffer);
    };
    const source = ctx.createMediaStreamSource(stream);
    source.connect(worklet);
    // The worklet writes no sound, but a node that is not connected to the output is never run.
    worklet.connect(ctx.destination);
    return {
      stop: () => {
        // The microphone ends first, so no more sound is queued.
        release();
        source.disconnect();
        worklet.port.onmessage = null;
        worklet.disconnect();
      },
    };
  } catch (e) {
    release();
    throw e;
  }
}
