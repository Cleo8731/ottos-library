// The item screen (PD-24, PD-25): one item at a time, in two panes that fill the panel and scroll apart, over one bar that runs across
// the bottom of both (the lines between them make a T upside down). The left pane is the problem: its statement (for an outside item, its name and link and a
// box to paste the statement), how to answer in a box of its own under it (the user, 2026-12-21), a code item's example tests and data files, then "Stuck or not sure where to start? Try:" and three ways in,
// drawn as links (the user, 2026-12-08): Reading the relevant Library Note (the skill's note in a window of its own, NoteWindow.tsx, so the
// problem and the work stay in place), Get a pre-written hint (the item's first nudge) and Ask for help (the box "Where are you stuck?" for a
// hint aimed at what the user wrote). The right pane is the workspace: the code box (CodeBox), the text box, pad and files (WrittenBox),
// the reference to tick for a design kept on paper (SketchReveal), or for an outside item the report (ReportForm). The bar
// (the user, 2026-12-10) holds Report at its left (a problem that is broken) and, together at its right, Skip (I already know this, or Too hard, I
// give up), an item's final answer in short (while its Final answer tab is not open), and the workspace's own Submit or Finish; Report
// and Skip each open a small window
// (ItemWindows.tsx). Teach me is not here: it appears on the result screen after Give up.
// Each pane can be popped out into a window of its own and brought back (PopOutPane.tsx); the side left behind takes the whole width, under
// a line that says where the other side is.
// Hints the user asked for are kept with the attempt, so they are listed again when the item reopens.
// Everything the user types is kept as they go, so leaving the item and coming back finds it as it was.
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { HIDDEN_SKILL_TITLE, type HintRecord, type ItemScreen, type Reveal } from "../../shared/practice-item.ts";
import { SquareArrowOutUpRight } from "lucide-react";
import { BarSlotProvider } from "../BottomBar.tsx";
import { FoldSummary } from "../Fold.tsx";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { useMicrophone } from "../dictation/useMicrophone.tsx";
import { useLasting, useUntilSeen } from "../lasting.ts";
import { stepActivity, useActivity } from "../lifetime/time-count.ts";
import { WorkButton, WorkError } from "../WorkButton.tsx";
import { Figure } from "./Figure.tsx";
import { plainMarkdown } from "./plain-markdown.ts";
import { CodeBox } from "./CodeBox.tsx";
import { ReportWindow, SkipWindow } from "./ItemWindows.tsx";
import { NoteWindow, openNoteWindow } from "./NoteWindow.tsx";
import { PopOutPane, openPopOut, type Side } from "./PopOutPane.tsx";
import { ReportForm } from "./ReportForm.tsx";
import { SketchReveal } from "./SketchReveal.tsx";
import { WrittenBox } from "./WrittenBox.tsx";
import { saveBeforeRead } from "./flush.ts";
import { itemFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";
import "./item.css";

// ---- Small hooks -------------------------------------------------------------------------------------------

/** What the user wrote in "Where are you stuck?" and has not asked about yet, kept for the item in the window's storage (a convenience: storage may be missing). */
const stuckKey = (itemId: number): string => `otto.practice.stuck.${itemId}`;

function loadStuck(itemId: number): string {
  try {
    return window.localStorage.getItem(stuckKey(itemId)) ?? "";
  } catch {
    return "";
  }
}

function keepStuck(itemId: number, text: string): void {
  try {
    if (text === "") window.localStorage.removeItem(stuckKey(itemId));
    else window.localStorage.setItem(stuckKey(itemId), text);
  } catch {
    // Without storage the words are kept only while the item is open.
  }
}

/**
 * The time spent on an item, counted without being shown (the user, 2026-12-01: a visible timer "adds unnecessary stress"). It is
 * saved every 15 seconds and when the item is left, and only the seconds with the item open count: it starts again from the saved
 * figure each time the item opens. The attempt records it as minutes, and Practice's conversation tells the Teacher about how long
 * the user worked.
 */
function useTimeSpent(itemId: number, start: number): { current: number } {
  const secondsRef = useRef(start);
  useEffect(() => {
    secondsRef.current = Math.max(secondsRef.current, start);
    const tick = setInterval(() => {
      secondsRef.current += 1;
    }, 1000);
    const save = setInterval(() => void window.otto.savePracticeWork(itemId, { seconds: secondsRef.current }), 15_000);
    return () => {
      clearInterval(tick);
      clearInterval(save);
      void window.otto.savePracticeWork(itemId, { seconds: secondsRef.current });
    };
  }, [itemId, start]);
  return secondsRef;
}

// ---- The screen ----------------------------------------------------------------------------------------------

/** Each pane can be in its own window. Stats counts one activity per tick in the window in front. */
function ProblemTime({ busy }: { busy: boolean }): null {
  useActivity(stepActivity({ kind: "problem" }, busy));
  return null;
}

interface Props {
  item: ItemScreen;
  /** The item was finished: the result screen opens for this attempt. */
  onFinished: (attemptId: number) => void;
  /** The problem was marked broken: its replacement is being written. */
  onBroken: () => void;
  onTooEasy: () => void;
  onKnow: () => void;
}

interface HintBoxProps {
  stuck: string;
  onStuck: (text: string) => void;
  busy: null | "hint" | "nudge";
  /** The work is being checked: no hint is asked for until it is done. */
  locked: boolean;
  /** Why the last hint asked for could not be written. */
  failure: string | null;
  onAsk: () => void;
}

/**
 * Ask for help (PD-24): the box "Where are you stuck?" for a hint aimed at what the user wrote, with the microphone to say it instead. It
 * is its own component so a recording ends with the box.
 */
function HintBox({ stuck, onStuck, busy, locked, failure, onAsk }: HintBoxProps): ReactElement {
  const area = useRef<HTMLTextAreaElement>(null);
  const mic = useMicrophone(area, onStuck, { disabled: busy !== null || locked });
  const blocked = busy !== null || locked || mic.busy || stuck.trim() === "";
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure !== null) box.current?.scrollIntoView({ block: "nearest" });
  }, [failure]);
  return (
    <div ref={box} className="item-hint-box">
      <label htmlFor="item-stuck" className="field-label">
        Where are you stuck?
      </label>
      <textarea id="item-stuck" ref={area} rows={3} value={stuck} placeholder="Say what you have tried and where it stops." onChange={(e) => onStuck(e.target.value)} />
      <div className="button-row">
        {mic.control}
        <WorkButton className="quiet" working={busy === "hint"} workingLabel="Writing a hint…" failed={failure !== null} disabled={blocked} onClick={onAsk}>
          Ask
        </WorkButton>
      </div>
      {failure !== null && <WorkError onRetry={blocked ? undefined : onAsk}>{failure}</WorkError>}
    </div>
  );
}

export function ItemView({ item, onFinished, onBroken, onTooEasy, onKnow }: Props): ReactElement {
  const [statement, setStatement] = useState(item.statement);
  const [pasting, setPasting] = useState(item.statement === null && item.workspace === "outside_site");
  const [draft, setDraft] = useState(item.statement ?? "");
  // A hint is written by a call that goes on when the user leaves the problem: the app keeps the hints it has seen arrive, by the problem
  // (lasting.ts). The record's own list is the longer one when hints were written before this window knew of them.
  const [keptHints, setHints] = useLasting<HintRecord[]>(`practice-item/${item.itemId}/hints`, item.work.hints);
  const hints = keptHints.length >= item.work.hints.length ? keptHints : item.work.hints;
  const [stuck, setStuckText] = useState(() => loadStuck(item.itemId));
  const setStuck = (text: string): void => {
    setStuckText(text);
    keepStuck(item.itemId, text);
  };
  const [helpOpen, setHelpOpen] = useLasting(`practice-item/${item.itemId}/ask-open`, stuck !== "");
  const help = useRef<HTMLElement>(null);
  const seenHints = useRef(hints.length);
  useEffect(() => {
    if (seenHints.current < hints.length) help.current?.querySelector(".item-hints > li:last-child")?.scrollIntoView({ block: "nearest" });
    seenHints.current = hints.length;
  }, [hints.length]);

  function toggleHelp(): void {
    setHelpOpen(!helpOpen);
    if (helpOpen) return;
    requestAnimationFrame(() => {
      const box = help.current?.querySelector(".item-hint-box");
      box?.scrollIntoView({ block: "nearest" });
      box?.querySelector("textarea")?.focus({ preventScroll: true });
    });
  }
  const [busy, setBusy] = useLasting<null | "hint" | "nudge">(`practice-item/${item.itemId}/help`, null);
  const [problem, setProblem] = useState<string | null>(null);
  /** Why the last hint or first nudge could not be written, shown under the link or button that asked. */
  const [helpProblem, setHelpProblem] = useUntilSeen<{ for: "hint" | "nudge"; reason: string } | null>(`practice-item/${item.itemId}/help-problem`, null);
  /** The window the skill's note is open in, if any. */
  const [noteWin, setNoteWin] = useState<Window | null>(null);
  const noteWinRef = useRef(noteWin);
  noteWinRef.current = noteWin;
  /** The small window open over the item, if any: Skip or Report. */
  const [window_, setWindow] = useState<null | "skip" | "report">(null);
  // The workspace's work being checked (its Submit, the same key the workspace keeps): Skip and Report wait until it is done, so the
  // result always belongs to the problem and the rung it was handed in on. Running a code box's example tests is not a submission.
  const [workBusy] = useLasting<unknown>(`practice-box/${item.itemId}/busy`, false);
  const checking = workBusy !== false && workBusy !== null && workBusy !== "run";
  const problemTime = <ProblemTime busy={checking || window_ !== null} />;
  /** Done was pressed on a sketch kept on paper: the reference is shown and the key points are ticked (PD-27). */
  const [reveal, setReveal] = useState<Reveal | null>(item.reveal);
  /** The right end of the bar: the workspace's Submit or Finish (and a final answer box) are put into it by the boxes. */
  const [bar, setBar] = useState<HTMLElement | null>(null);
  /** The sides drawn in windows of their own, if any. */
  const [popOuts, setPopOuts] = useState<Record<Side, Window | null>>({ problem: null, work: null });
  const popOutsRef = useRef(popOuts);
  popOutsRef.current = popOuts;
  // Leaving the item closes its pop-outs and the note's window.
  useEffect(
    () => () => {
      for (const w of [...Object.values(popOutsRef.current), noteWinRef.current]) w?.close();
    },
    [],
  );
  const popOut = (side: Side): void => {
    const opened = openPopOut(side);
    if (opened !== null) setPopOuts((p) => ({ ...p, [side]: opened }));
  };
  const bringBack = (side: Side): void => {
    const w = popOutsRef.current[side];
    setPopOuts((p) => ({ ...p, [side]: null }));
    // Closed once the side is back in place, so nothing in it is drawn into a page that is going away.
    setTimeout(() => {
      if (w !== null && !w.closed) w.close();
    }, 0);
  };
  const timeSpent = useTimeSpent(item.itemId, item.work.seconds);
  const outside = item.workspace === "outside_site";
  const climbing = item.phase !== "mastered";

  // A pasted statement is saved as soon as it changes (a short wait lets a paste land first); no call is made.
  const saved = useRef<string | null>(statement ?? "");
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const keepStatement = useCallback(
    async (text: string): Promise<void> => {
      if (text === saved.current) return;
      saved.current = text;
      const result = await window.otto.savePracticeStatement(item.itemId, text);
      if (text !== draftRef.current) return;
      if (result.ok) setStatement(text.trim() === "" ? null : text);
      else {
        saved.current = null;
        setPasting(true);
        setProblem(result.reason);
      }
    },
    [item.itemId],
  );
  useEffect(() => {
    if (!pasting) return undefined;
    const wait = setTimeout(() => void keepStatement(draft), 300);
    return () => clearTimeout(wait);
  }, [draft, pasting, keepStatement]);
  useEffect(
    () => () => {
      void keepStatement(draftRef.current);
    },
    [keepStatement],
  );

  async function ask(): Promise<void> {
    setProblem(null);
    setHelpProblem(null);
    setBusy("hint");
    const unsaved = await saveBeforeRead(item.itemId);
    if (unsaved !== null) {
      setBusy(null);
      setHelpProblem({ for: "hint", reason: unsaved });
      return;
    }
    const asked = stuck;
    const result = await window.otto.askPracticeHint(item.itemId, asked);
    setBusy(null);
    if (result.ok) {
      setHints((h) => [...h, result.hint]);
      // The box empties only if it still holds the question that was answered (the kept copy is the latest, even after the user left
      // the item): words typed while the hint was written stay.
      if (loadStuck(item.itemId) === asked) setStuck("");
    } else setHelpProblem({ for: "hint", reason: result.reason });
  }

  async function nudge(): Promise<void> {
    setProblem(null);
    setHelpProblem(null);
    setBusy("nudge");
    const result = await window.otto.showPracticeNudge(item.itemId);
    setBusy(null);
    if (result.ok) setHints((h) => [...h, result.hint]);
    else setHelpProblem({ for: "nudge", reason: result.reason });
  }

  /** Opens the skill's note in its own window, or brings the window forward when it is open already. */
  async function study(): Promise<void> {
    const open = noteWinRef.current;
    const w = open !== null && !open.closed ? open : openNoteWindow();
    if (w === null) return;
    w.focus();
    setNoteWin(w);
    // Opening the note is the whole of Study: no call. A pass after it counts as study (P-14).
    const result = await window.otto.openPracticeStudy(item.itemId);
    if (!result.ok) setProblem(result.reason);
  }

  // A failed Give up or report closes its window, so the reason shows on the item screen.
  async function giveUp(): Promise<void> {
    setProblem(null);
    // The work as it stands now, handwritten pages included, is what the result and Teach me show, so it is saved first.
    const unsaved = await saveBeforeRead(item.itemId);
    if (unsaved !== null) {
      setWindow(null);
      setProblem(unsaved);
      return;
    }
    const result = await window.otto.givePracticeUp(item.itemId);
    if (result.ok) onFinished(result.attemptId);
    else {
      setWindow(null);
      setProblem(result.reason);
    }
  }

  async function markBroken(reason: string): Promise<void> {
    setProblem(null);
    const result = await window.otto.markPracticeBroken(item.itemId, reason);
    if (result.ok) onBroken();
    else {
      setWindow(null);
      setProblem(result.reason);
    }
  }

  const dataFiles = item.codeBox?.dataFiles ?? [];

  return (
    <BarSlotProvider value={bar}>
      <div className={`item-layout${popOuts.problem !== null || popOuts.work !== null ? " has-away" : ""}${(popOuts.problem === null) !== (popOuts.work === null) ? " one-pane" : ""}`}>
        {(popOuts.problem !== null || popOuts.work !== null) && (
          <div className="item-away">
            {(["problem", "work"] as const).map((side) => {
              const w = popOuts[side];
              if (w === null) return null;
              return (
                <p key={side}>
                  {side === "problem" ? "The problem is" : "Your work is"} open in its own window.
                  <button type="button" className="practice-link" onClick={() => w.focus()}>
                    Show it
                  </button>
                  <button type="button" className="practice-link" onClick={() => bringBack(side)}>
                    Bring it back
                  </button>
                </p>
              );
            })}
          </div>
        )}
        <PopOutPane side="problem" className="item-side" place={`practice/item/${item.itemId}`} popOut={popOuts.problem} title={item.title === HIDDEN_SKILL_TITLE ? "The problem" : `${item.title}: the problem`} what="the problem" onPopOut={() => popOut("problem")} onBringBack={() => bringBack("problem")}>
          <>
            {problemTime}
            <h2 className="item-title">{item.title}</h2>

            <section className="item-problem" aria-label="The problem">
              {item.name !== null && (
                <p className="item-name">
                  <strong>{item.name}</strong>
                  {item.url !== null && (
                    <>
                      {" "}
                      <a href={item.url} target="_blank" rel="noreferrer">
                        Open it on {item.where?.replace(/^on /, "") ?? "its site"}
                      </a>
                    </>
                  )}
                </p>
              )}
              {item.source != null && <p className="item-source muted">This problem is {item.source}.</p>}
              {statement !== null && !pasting && (
                <div className="practice-statement">
                  <FiguresOf owner={itemFigures(item.itemId)}>
                    <LessonMarkdown text={item.plainStatement === true ? plainMarkdown(statement) : statement} />
                  </FiguresOf>
                </div>
              )}
              {item.handIn !== null && statement !== null && !pasting && (
                <section className="item-hand-in" aria-label="How to answer">
                  <p className="role-label item-hand-in-label">How to answer</p>
                  <LessonMarkdown text={item.handIn} />
                </section>
              )}
              {/* Under the words, because the page's picture can fill the pane: the question and how to answer it are in view when the problem opens. */}
              {item.hasFigure === true && <Figure itemId={item.itemId} />}
              {outside && (pasting || statement === null) && (
                <div className="item-paste">
                  <label htmlFor="item-statement" className="field-label">
                    {statement === null ? "Paste the problem's statement" : "The problem's statement"}
                  </label>
                  {statement === null && <p className="muted">The app cannot read this site.</p>}
                  <textarea id="item-statement" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} />
                  {draft.trim() !== "" && (
                    <button type="button" className="quiet small" onClick={() => {
                      void keepStatement(draft);
                      setStatement(draft);
                      setPasting(false);
                    }}>
                      Use this statement
                    </button>
                  )}
                </div>
              )}
              {outside && statement !== null && !pasting && (
                <button type="button" className="practice-link item-change" onClick={() => setPasting(true)}>
                  Change the statement
                </button>
              )}
              {item.workspace === "code_box" && item.exampleTests.length > 0 && (
                <div className="codebox-examples">
                  <h3>Example tests</h3>
                  <ul>
                    {item.exampleTests.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ul>
                </div>
              )}
              {item.workspace === "code_box" && dataFiles.length > 0 && (
                <div className="codebox-data">
                  <h3>Data files</h3>
                  <p className="muted">Your code can open these by name.</p>
                  {dataFiles.map((f) => (
                    <details key={f.name}>
                      <FoldSummary>{f.name}</FoldSummary>
                      <pre>{f.content}</pre>
                    </details>
                  ))}
                </div>
              )}
            </section>

            {problem !== null && (
              <p className="practice-problem" role="alert">
                {problem}
              </p>
            )}

            {reveal === null && (
              <section ref={help} className="item-helps" aria-label="Help">
                <p className="item-stuck-lead">Stuck or not sure where to start? Try:</p>
                <ul className="item-stuck-list">
                  {item.studyNotes.length > 0 && (
                    <li>
                      <button type="button" className="item-stuck-link" title="Opens the skill's note in a window of its own" disabled={checking} onClick={() => void study()}>
                        Reading the relevant Library Note
                        <SquareArrowOutUpRight size={15} aria-hidden="true" />
                      </button>
                    </li>
                  )}
                  {!hints.some((h) => h.kind === "nudge") && (
                    <li>
                      <WorkButton className="item-stuck-link" working={busy === "nudge"} workingLabel="Getting the hint…" failed={helpProblem?.for === "nudge"} tick={false} disabled={busy !== null || checking} onClick={() => void nudge()}>
                        Get a pre-written hint
                      </WorkButton>
                    </li>
                  )}
                  <li>
                    <button type="button" className="item-stuck-link" aria-expanded={helpOpen} onClick={toggleHelp}>
                      Ask for help
                    </button>
                    {!helpOpen && busy === "hint" && <span className="muted" role="status"> Writing a hint…</span>}
                  </li>
                </ul>
                {!helpOpen && helpProblem?.for === "hint" && <WorkError>{helpProblem.reason}</WorkError>}
                {helpProblem?.for === "nudge" && <WorkError onRetry={busy !== null || checking ? undefined : () => void nudge()}>{helpProblem.reason}</WorkError>}
                {helpOpen && <HintBox stuck={stuck} onStuck={setStuck} busy={busy} locked={checking} failure={helpProblem?.for === "hint" ? helpProblem.reason : null} onAsk={() => void ask()} />}
                {hints.length > 0 && (
                  <ol className="item-hints" aria-label="Your hints so far">
                    {hints.map((h, i) => (
                      <li key={`${h.at}-${i}`}>
                        <span className="label">{h.kind === "nudge" ? "Pre-written hint" : `Hint ${hints.slice(0, i + 1).filter((x) => x.kind === "stuck").length}`}</span>
                        {h.kind === "stuck" && <p className="item-hint-asked muted">You wrote: {h.stuck}</p>}
                        <LessonMarkdown text={h.text} />
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}
          </>
        </PopOutPane>

        <PopOutPane side="work" className="item-work" popOut={popOuts.work} title={item.title === HIDDEN_SKILL_TITLE ? "Your work" : `${item.title}: your work`} what="your work" withBar onPopOut={() => popOut("work")} onBringBack={() => bringBack("work")}>
          {problemTime}
          {item.workspace === "code_box" && <CodeBox item={item} onFinished={onFinished} />}
          {/* The problem's drawn figures reach the work box too: a page of the pad can be drawn over each. */}
          {(item.workspace === "text_box" || item.workspace === "paper") && reveal === null && (
            <FiguresOf owner={itemFigures(item.itemId)}>
              <WrittenBox item={item} onFinished={onFinished} onRevealed={setReveal} />
            </FiguresOf>
          )}
          {reveal !== null && <SketchReveal itemId={item.itemId} reveal={reveal} initial={item.work.ticks} onFinished={onFinished} />}
          {outside && <ReportForm item={item} statementPasted={statement !== null} secondsSoFar={() => timeSpent.current} onFinished={onFinished} />}
        </PopOutPane>
        {/* The bar across the bottom of both panes, always in view: Report at its left; at its right Skip, then the workspace's own
            buttons (a final answer box, then Submit or Finish). */}
        <div className="item-bar">
          <div className="item-bar-start">
            {reveal === null && (
              <button type="button" className="item-bar-link item-report-link" disabled={checking} title={checking ? "Your work is being checked." : undefined} onClick={() => setWindow("report")}>
                Report
              </button>
            )}
          </div>
          <div className="item-bar-end">
            {reveal === null && (
              <button type="button" className="item-bar-link item-skip-link" disabled={checking} title={checking ? "Your work is being checked." : undefined} onClick={() => setWindow("skip")}>
                Skip
              </button>
            )}
            <div ref={setBar} className="item-bar-work" />
          </div>
        </div>
      </div>
      {window_ === "skip" && <SkipWindow climbing={climbing} onKnow={climbing ? onTooEasy : onKnow} onGiveUp={giveUp} onClose={() => setWindow(null)} />}
      {window_ === "report" && <ReportWindow onSend={markBroken} onClose={() => setWindow(null)} />}
      {noteWin !== null && <NoteWindow win={noteWin} notes={item.studyNotes} onClosed={() => setNoteWin(null)} />}
    </BarSlotProvider>
  );
}
