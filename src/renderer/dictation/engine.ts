// One recording from the microphone to Deepgram's Nova-3 and back to words (M20.3), copied in its working parts from an earlier
// study app's dictation and made free of React and of the browser so a test can drive it with a fake socket and a fake microphone.
//
// How a recording goes: the microphone starts at once and the token is fetched at the same time; the sound waits in a queue until the
// socket opens, then goes out in order, so the first words are never lost. Deepgram sends back finished phrases, and they are kept,
// not shown. When the user stops, the microphone dies first, Deepgram is told the stream is closed, it sends the last phrases and closes
// the socket, and the words are handed over once, joined.
import { DICTATION_LANGUAGE, LISTEN_URL } from "./listen-url.ts";
import type { DictationTokenResult } from "../../shared/dictation.ts";

export { DICTATION_LANGUAGE, LISTEN_URL };

/**
 * Guards against a broken run. Neither restarts a recording, and both keep what was heard so far.
 *
 * CONNECT_LIMIT_MS: a socket that never opens. A token request, which goes to the same server, took 305 to 364 ms in three real
 * requests (2026-12-01), so 30 s is about 80 times the largest; no socket was opened to measure the handshake itself. Past it the recording ends with a message and the box keeps its words.
 *
 * STOP_WAIT_MS: after "close the stream", Deepgram sends its last phrases and closes the socket. This waits for that close, and
 * hands over the words anyway when it never comes. 3 s is that earlier app's value from the user's own use (not measured here).
 */
export const CONNECT_LIMIT_MS = 30_000;
export const STOP_WAIT_MS = 3_000;

const NOT_CONNECTED = "The app could not connect to Deepgram. Check the internet connection and the key, then try again. What you typed is untouched.";
const LOST_WITH_WORDS = "The connection to Deepgram was lost. The words heard before it dropped were added.";
const NOT_SENT = "The app could not connect to Deepgram, so what you said was not turned into words. What you typed is untouched.";

export type Phase = "idle" | "connecting" | "recording" | "stopping";

/** The part of a WebSocket the engine uses; a test gives it a fake. */
export interface SocketLike {
  readonly readyState: number;
  send(data: Frame | string): void;
  close(): void;
  addEventListener(type: "open" | "close" | "message", listener: (event: { data?: unknown }) => void): void;
}
export const SOCKET_OPEN = 1;

/** 128 ms of sound: 16-bit numbers, as the worklet makes them. */
export type Frame = Int16Array<ArrayBuffer>;

/** A live microphone: stop() ends it. */
export interface Capture {
  stop(): void;
}

export interface EngineDeps {
  /** A token for one socket. Asked for again, fresh, if the socket drops and one reconnect is tried. */
  getToken(): Promise<DictationTokenResult>;
  /** Opens the microphone and calls `onAudio` for each 128 ms of sound (16-bit, 16 kHz, one channel) and `onLevel` for its loudness. */
  startCapture(onAudio: (frame: Frame) => void, onLevel: (rms: number) => void): Promise<Capture>;
  openSocket(url: string, protocols: string[]): SocketLike;
}

export interface EngineEvents {
  phase(phase: Phase): void;
  /** A plain sentence for the box: why the recording could not start or did not finish. */
  error(message: string): void;
  /** The loudness of the latest 8 ms, 0 to 1. Called very often. */
  level(rms: number): void;
  /** The words of the whole recording, once, when it ends. Not called when nothing was said. */
  words(text: string): void;
}

export interface Timing {
  connectLimitMs: number;
  stopWaitMs: number;
}

/** What to tell the user when the microphone would not open. */
export function describeMicProblem(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  const text = error instanceof Error ? error.message : "";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return "No microphone was found. Plug one in or turn it on, then press the microphone again.";
  if (name === "NotAllowedError" || name === "SecurityError") {
    // Chromium words a refusal by Windows itself as "Permission denied by system".
    return /system/i.test(text)
      ? "Windows is not letting the app use the microphone. Open Windows Settings, Privacy and security, Microphone, and turn on access for desktop apps."
      : "The app was not allowed to use the microphone.";
  }
  if (name === "NotReadableError" || name === "AbortError") return "The microphone could not be opened. Another program may be using it.";
  return "The microphone could not be started.";
}

export class DictationSession {
  phase: Phase = "idle";
  private generation = 0;
  private capture: Capture | null = null;
  private socket: SocketLike | null = null;
  private queue: Frame[] = [];
  private finals: string[] = [];
  private stopAsked = false;
  private reconnected = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** The sockets that have opened at least once, to tell "never connected" from "dropped". */
  private opened = new WeakSet<SocketLike>();

  private readonly deps: EngineDeps;
  private readonly on: EngineEvents;
  private readonly timing: Timing;

  constructor(deps: EngineDeps, on: EngineEvents, timing: Timing = { connectLimitMs: CONNECT_LIMIT_MS, stopWaitMs: STOP_WAIT_MS }) {
    this.deps = deps;
    this.on = on;
    this.timing = timing;
  }

  private setPhase(next: Phase): void {
    this.phase = next;
    this.on.phase(next);
  }

  /** Starts a recording. Resolves when the recording has started or has failed (the failure is reported through `error`). */
  async start(): Promise<void> {
    if (this.phase !== "idle") return;
    const gen = ++this.generation;
    this.queue = [];
    this.finals = [];
    this.stopAsked = false;
    this.reconnected = false;
    this.setPhase("connecting");

    // The token and the microphone are asked for together, since the microphone is the slower of the two.
    const token = this.deps.getToken();
    token.catch(() => undefined);
    let capture: Capture;
    try {
      capture = await this.deps.startCapture(
        (frame) => this.hear(gen, frame),
        (rms) => gen === this.generation && this.on.level(rms),
      );
    } catch (e) {
      if (gen !== this.generation) return;
      this.on.error(describeMicProblem(e));
      this.finish(gen, false);
      return;
    }
    // The recording was thrown away or ended while the microphone was opening.
    if (gen !== this.generation) {
      capture.stop();
      return;
    }
    this.capture = capture;
    // Stop was pressed while the microphone was still opening: nothing was heard.
    if (this.stopAsked) {
      this.finish(gen, true);
      return;
    }
    let result: DictationTokenResult;
    try {
      result = await token;
    } catch {
      result = { ok: false, reason: "failed", message: "Deepgram could not give a token just now. Try again in a moment." };
    }
    if (gen !== this.generation) return;
    if (!result.ok) {
      this.on.error(result.message);
      this.finish(gen, false);
      return;
    }
    this.connect(gen, result.token);
  }

  /** Stops, then adds what was heard: the microphone ends first, then Deepgram is told to finish and sends its last phrases. */
  stop(): void {
    if (this.phase !== "connecting" && this.phase !== "recording") return;
    const gen = this.generation;
    this.stopAsked = true;
    this.setPhase("stopping");
    this.capture?.stop();
    this.capture = null;
    const socket = this.socket;
    if (socket === null) {
      // Still opening the microphone or asking for a token: if a socket is coming, the queue goes out when it opens.
      if (this.queue.length === 0) this.finish(gen, true);
      return;
    }
    if (socket.readyState === SOCKET_OPEN) this.closeStream(gen, socket);
    // A socket still opening is told to close the stream as soon as it opens (see connect).
  }

  /** Ends the recording and throws away what was heard (the box is gone). */
  discard(): void {
    if (this.phase === "idle") return;
    this.finals = [];
    this.finish(this.generation, false);
  }

  private hear(gen: number, frame: Frame): void {
    if (gen !== this.generation) return;
    const socket = this.socket;
    if (socket !== null && socket.readyState === SOCKET_OPEN) socket.send(frame);
    else this.queue.push(frame);
  }

  private closeStream(gen: number, socket: SocketLike): void {
    try {
      socket.send(JSON.stringify({ type: "CloseStream" }));
    } catch {
      this.finish(gen, true);
      return;
    }
    // Deepgram sends the last phrases and closes. If it never closes, the words so far are handed over anyway.
    this.stopTimer = setTimeout(() => this.finish(gen, true), this.timing.stopWaitMs);
  }

  private connect(gen: number, token: string): void {
    // A token is sent as the "bearer" subprotocol; "token" is for raw keys only.
    const socket = this.deps.openSocket(LISTEN_URL, ["bearer", token]);
    this.socket = socket;
    this.connectTimer = setTimeout(() => {
      if (gen !== this.generation) return;
      this.on.error("Deepgram did not answer in time, so the recording ended. What you typed is untouched.");
      this.finish(gen, true);
    }, this.timing.connectLimitMs);

    socket.addEventListener("open", () => {
      if (gen !== this.generation || this.socket !== socket) return;
      this.clearTimer("connectTimer");
      this.opened.add(socket);
      // What the microphone heard while the socket was opening goes first, in order; Deepgram accepts it faster than real time.
      for (const frame of this.queue) socket.send(frame);
      this.queue = [];
      if (this.stopAsked) this.closeStream(gen, socket);
      else this.setPhase("recording");
    });
    socket.addEventListener("message", (event) => {
      if (gen !== this.generation || this.socket !== socket || typeof event.data !== "string") return;
      let message: { type?: string; is_final?: boolean; channel?: { alternatives?: { transcript?: string }[] } };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      const text = message.channel?.alternatives?.[0]?.transcript;
      if (message.type === "Results" && message.is_final === true && typeof text === "string" && text.trim() !== "") this.finals.push(text.trim());
    });
    socket.addEventListener("close", () => {
      if (gen !== this.generation || this.socket !== socket) return;
      // The close after "close the stream" is the normal end: Deepgram has sent everything.
      if (this.stopAsked) {
        // Stopped before the socket ever opened: what was said could not be sent, and the box says so.
        if (!this.opened.has(socket) && this.queue.length > 0) this.on.error(NOT_SENT);
        this.finish(gen, true);
        return;
      }
      this.reconnect(gen);
    });
  }

  /** The socket dropped while recording: one more try with a fresh token (the old one may have run out); then the words so far are kept. */
  private reconnect(gen: number): void {
    this.clearTimer("connectTimer");
    this.socket = null;
    if (this.reconnected) {
      this.on.error(this.finals.length > 0 ? LOST_WITH_WORDS : NOT_CONNECTED);
      this.finish(gen, true);
      return;
    }
    this.reconnected = true;
    void this.deps.getToken().then(
      (result) => {
        if (gen !== this.generation) return;
        if (result.ok) this.connect(gen, result.token);
        else {
          this.on.error(this.finals.length > 0 ? `${result.message} The words heard before the connection dropped were added.` : result.message);
          this.finish(gen, true);
        }
      },
      () => {
        if (gen !== this.generation) return;
        this.on.error(this.finals.length > 0 ? LOST_WITH_WORDS : NOT_CONNECTED);
        this.finish(gen, true);
      },
    );
  }

  private clearTimer(which: "connectTimer" | "stopTimer"): void {
    const timer = this[which];
    if (timer !== null) clearTimeout(timer);
    this[which] = null;
  }

  /** The end of every recording: release the microphone and the socket, hand over the words (once) when asked, and go idle. */
  private finish(gen: number, deliver: boolean): void {
    if (gen !== this.generation) return;
    this.generation++;
    this.clearTimer("connectTimer");
    this.clearTimer("stopTimer");
    this.capture?.stop();
    this.capture = null;
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {
      // Already closed.
    }
    this.queue = [];
    const text = this.finals.join(" ");
    this.finals = [];
    this.setPhase("idle");
    if (deliver && text !== "") this.on.words(text);
  }
}
