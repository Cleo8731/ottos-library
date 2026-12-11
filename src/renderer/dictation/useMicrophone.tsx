// The microphone for a box the user types in (M20.3, M20.4, PD-24): a button beside the box. Press it, speak, and press again (or Esc)
// to add the words at the box's cursor, or at its end when the box was never clicked. Nothing the user typed is ever replaced.
// While it listens only the level meter moves: the words appear all at once, when it stops.
//
// Use it like this: `const mic = useMicrophone(areaRef, setText, { disabled: busy });`, put `{mic.control}` under the box, and add
// `mic.busy` to the disabled test of the box's send button, so words still on their way are not left behind.
import { useCallback, useEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { Loader, Mic, Square } from "lucide-react";
import { flushSync } from "react-dom";
import { useHostWindow } from "../host-window.ts";
import { ICON } from "../icons.tsx";
import { startCapture } from "./capture.ts";
import { DictationSession, type EngineDeps, type Phase } from "./engine.ts";
import { insertSpoken } from "./insert.ts";
import "./dictation.css";

type Box = HTMLTextAreaElement | HTMLInputElement;

const realDeps: EngineDeps = {
  getToken: () => window.otto.getDictationToken(),
  startCapture,
  openSocket: (url, protocols) => new WebSocket(url, protocols),
};

/** Loudness (0 to 1 from the worklet) mapped to the meter's height: a quiet room near nothing, speech around the middle. */
const FLOOR_DB = -50;
const CEILING_DB = -10;
export function levelToMeter(rms: number): number {
  if (rms <= 0) return 0;
  return Math.max(0, Math.min(1, (20 * Math.log10(rms) - FLOOR_DB) / (CEILING_DB - FLOOR_DB)));
}

const METER_CELLS = 32;
const METER_TICK_MS = 60;

/** The bars: the latest loudness, sampled every 60 ms into a short history. It repaints alone, so the box never re-renders with it. */
function LevelMeter({ levelRef }: { levelRef: { current: number } }): ReactElement {
  const [bars, setBars] = useState<number[]>(() => new Array<number>(METER_CELLS).fill(0));
  useEffect(() => {
    const tick = setInterval(() => setBars((old) => [...old.slice(1), levelToMeter(levelRef.current)]), METER_TICK_MS);
    return () => clearInterval(tick);
  }, [levelRef]);
  return (
    <span className="mic-meter" role="img" aria-label="Sound level">
      {bars.map((v, i) => (
        <span key={i} className="mic-bar" style={{ height: `${2 + Math.round(v * 14)}px` }} />
      ))}
    </span>
  );
}

/** The box that is listening now, if any: one microphone at a time in the whole window. */
let listeningBox: symbol | null = null;

export interface Microphone {
  /** True from the press until the words are added: the box's send button waits for it. */
  busy: boolean;
  /** The button, its level meter and its message. Put it right under the box. */
  control: ReactElement;
}

export function useMicrophone(target: RefObject<Box | null>, onChange: (text: string) => void, options: { disabled?: boolean } = {}): Microphone {
  const id = useRef(Symbol("microphone")).current;
  const [phase, setPhase] = useState<Phase>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const levelRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Whether the user has ever put the cursor in the box: until then there is no cursor to honour and the words go to the end.
  const touched = useRef(false);
  // The window the box is in: the app's own, or a pop-out (host-window.ts).
  const host = useHostWindow();
  useEffect(() => {
    // Listening on the document, not on the box, because a box may appear after this runs.
    const mark = (e: FocusEvent): void => {
      if (e.target === target.current) touched.current = true;
    };
    host.document.addEventListener("focusin", mark);
    return () => host.document.removeEventListener("focusin", mark);
  }, [target, host]);

  const session = useRef<DictationSession | null>(null);
  if (session.current === null) {
    session.current = new DictationSession(realDeps, {
      phase: (p) => {
        setPhase(p);
        if (p === "idle" && listeningBox === id) listeningBox = null;
      },
      error: setProblem,
      level: (rms) => {
        levelRef.current = rms;
      },
      words: (text) => {
        const box = target.current;
        if (box === null) return;
        const caret = touched.current ? (box.selectionEnd ?? box.value.length) : box.value.length;
        const next = insertSpoken(box.value, caret, text);
        // The new text is put in the box at once, so the cursor can go after the words without waiting for a frame.
        flushSync(() => onChangeRef.current(next.text));
        box.setSelectionRange(next.caret, next.caret);
      },
    });
  }
  const engine = session.current;

  // A box that goes away takes its recording with it, and what was heard is dropped.
  useEffect(
    () => () => {
      engine.discard();
      if (listeningBox === id) listeningBox = null;
    },
    [engine, id],
  );

  // Esc stops and adds the words, wherever the cursor is, before anything else on the page sees the key.
  const active = phase === "connecting" || phase === "recording";
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      engine.stop();
    };
    host.addEventListener("keydown", onKey, true);
    return () => host.removeEventListener("keydown", onKey, true);
  }, [active, engine, host]);

  const press = useCallback((): void => {
    if (engine.phase === "connecting" || engine.phase === "recording") {
      engine.stop();
      return;
    }
    if (engine.phase !== "idle") return;
    if (listeningBox !== null && listeningBox !== id) {
      setProblem("Another box is listening. Press its microphone to stop it first.");
      return;
    }
    listeningBox = id;
    setProblem(null);
    levelRef.current = 0;
    void engine.start();
  }, [engine, id]);

  const stopping = phase === "stopping";
  const label = phase === "idle" ? "Speak" : stopping ? "Adding your words…" : "Stop";
  const control = (
    <div className="mic-row">
      <button
        type="button"
        className={`quiet mic-button${active ? " listening" : ""}`}
        aria-pressed={active}
        disabled={(options.disabled ?? false) || stopping}
        title={phase === "idle" ? "Speak your answer: press, talk, then press again to add the words" : undefined}
        // Pressing the button must not take the cursor out of the box, or the words would lose their place.
        onMouseDown={(e) => e.preventDefault()}
        onClick={press}
      >
        {phase === "idle" ? <Mic {...ICON} size={16} /> : stopping ? <Loader {...ICON} size={16} className="mic-spin" /> : <Square {...ICON} size={14} />}
        {label}
      </button>
      {(active || stopping) && <LevelMeter levelRef={levelRef} />}
      {active && (
        <span className="mic-hint muted">
          {phase === "connecting" ? "Starting… you can already speak. " : ""}Press again or Esc to add what you said.
        </span>
      )}
      {problem !== null && (
        <p className="mic-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
  return { busy: phase !== "idle", control };
}
