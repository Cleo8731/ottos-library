// The review screen (RD-32 to RD-36): one row for each concept answered in the sitting, misses first and open, passes
// folded to their stem and answer. Rows carried from earlier sittings sit above them. Each row has the user's Unclear
// tick with a one-line note (typing a note ticks the row; the tick changes no grade), the note link (the note opens in a window
// of its own, so the answers stay in place beside it; leaving this page closes it), and a small
// "The key is wrong" button that asks to confirm. A row may come ticked, with a line saying why. Enter presses Continue, and
// Continue takes the focus when the screen opens (M5). Continue sits in a bar at the bottom of the panel with the count of
// ticked rows, so the way on is in view however long the page is.
import { useEffect, useRef, useState, type ReactElement } from "react";
import { ChevronRight } from "lucide-react";
import { moveFocusInto, shortcutOf, useAnswerKeys } from "../answer-keys.ts";
import { KeyChip } from "../KeyChip.tsx";
import { useLasting } from "../lasting.ts";
import { buildCiteIndex } from "../learn/citations.ts";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { QuestionBlockView } from "../learn/QuestionBlock.tsx";
import { givenInWords } from "../../shared/question-words.ts";
import type { StudyNote } from "../../shared/practice-item.ts";
import type { PreTick, ReviewedAnswer, ReviewRow, ReviewScreen } from "../../shared/review-session.ts";
import { ICON } from "../icons.tsx";
import { ModelMenu } from "../ModelMenu.tsx";
import { PageMessage } from "../PageMessage.tsx";
import { NoteWindow, openNoteWindow } from "../practice/NoteWindow.tsx";
import { usePressed, WorkButton } from "../WorkButton.tsx";
import { formatDay } from "../goals/format-day.ts";
import { questionFigures, withoutFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";
import { Count } from "./ReviewParts.tsx";

/** The line under a row that came ticked (RD-34). */
export const PRE_TICK_LINES: Record<PreTick, string> = {
  missed_twice: "Missed at its last two reviews, so it is ticked for you.",
  carried: "You ticked this before and did not finish it.",
};

/** What the user gave, in words, for a folded row. */
function givenOf(a: ReviewedAnswer): string {
  if (a.response.kind === "idk") return "I don't know";
  return givenInWords(a.written.question, a.response) ?? "";
}

const GRADE_WORDS: Record<ReviewedAnswer["grade"], string> = { pass: "Right", miss: "Not quite", idk: "I don't know" };
/** The words before the day of an earlier answer that stands under a newer one. */
const EARLIER_WORDS: Record<ReviewedAnswer["grade"], string> = { pass: "Earlier answer, ticked,", miss: "Earlier miss,", idk: "Earlier “I don't know”," };

interface AnswerProps {
  place: string;
  answer: ReviewedAnswer;
  /** Label above an answer from an earlier day: "Earlier miss, 12 December". It says how the answer went, as a row's heading does for the current one. */
  heading?: string | undefined;
  /** The answer being confirmed as having a wrong key, if this one. */
  confirming: boolean;
  busy: boolean;
  onAskKeyWrong: () => void;
  onConfirmKeyWrong: (line: string) => void;
  onCancelKeyWrong: () => void;
}

/** One answered question as it was shown, now with its grade, feedback and [1] citation, and "The key is wrong". */
function AnswerBlock({ place, answer, heading, confirming, busy, onAskKeyWrong, onConfirmKeyWrong, onCancelKeyWrong }: AnswerProps): ReactElement {
  const [line, setLine] = useLasting(`${place}/reason/${answer.answerId}`, "");
  const button = useRef<HTMLButtonElement>(null);
  const reason = useRef<HTMLInputElement>(null);
  const cancel = () => {
    setLine("");
    onCancelKeyWrong();
    requestAnimationFrame(() => button.current?.focus());
  };
  const { question } = answer.written;
  const index = buildCiteIndex({
    blocks: [{ kind: "question", question }],
    citations: answer.written.citations,
    ...(answer.written.noteTitles === undefined ? {} : { noteTitles: answer.written.noteTitles }),
  });
  return (
    <div className="review-answer">
      {heading !== undefined && <p className="review-answer-heading">{heading}</p>}
      <FiguresOf owner={questionFigures(answer.questionId)}>
        <QuestionBlockView question={question} response={answer.response} onAnswer={() => undefined} index={index} showVerdict={false} />
      </FiguresOf>
      {confirming ? (
        <div className="key-wrong-confirm" role="group" aria-label="Confirm: the key is wrong" onKeyDown={(event) => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) cancel();
        }}>
          <p>
            Take this answer out of your memory record? The question is dropped for good, and a new one is written.
          </p>
          <input ref={reason} type="text" aria-label="What was wrong with the key (optional)" placeholder="What was wrong? (optional)" disabled={busy} value={line} onChange={(e) => setLine(e.target.value)} />
          <div className="key-wrong-actions button-row">
            <button type="button" className="quiet" disabled={busy} onClick={() => onConfirmKeyWrong(line)}>
              Take it out
            </button>
            <button type="button" className="quiet" disabled={busy} onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className="key-wrong-line">
          <button type="button" ref={button} className="key-wrong-button" disabled={busy} onClick={() => {
            onAskKeyWrong();
            requestAnimationFrame(() => reason.current?.focus());
          }}>
            The key is wrong
          </button>
        </p>
      )}
    </div>
  );
}

interface RowProps {
  sessionId: number;
  row: ReviewRow;
  busy: boolean;
  today: string;
  onTick: (noteId: string, ticked: boolean, note: string) => void;
  onKeyWrong: (answerId: number, line: string) => void;
  onOpenNote: (note: StudyNote) => void;
}

/** One concept's row. A miss is open; a pass is folded to its stem and answer, which an open row shows in full below instead. */
export function RowView({ sessionId, row, busy, today, onTick, onKeyWrong, onOpenNote }: RowProps): ReactElement {
  const { ticked } = row;
  const [note, setNote] = useState(row.note);
  const place = `review/${sessionId}/row/${row.noteId}`;
  const [confirming, setConfirming] = useLasting<number | null>(`${place}/confirm`, null);
  const main = row.current ?? (row.earlier[0] as ReviewedAnswer);
  const miss = main.grade !== "pass";
  const [expanded, setExpanded] = useLasting(`${place}/expanded`, miss);
  const line = ticked ? (row.preTick === null ? null : PRE_TICK_LINES[row.preTick]) : null;
  const answers: { answer: ReviewedAnswer; heading?: string }[] = [
    ...(row.current === null ? [] : [{ answer: row.current }]),
    // In a row from before, the heading has the grade of the answer it shows first, so that answer needs only its day.
    ...row.earlier.map((answer) => ({ answer, heading: `${answer === main ? "Answered" : EARLIER_WORDS[answer.grade]} ${answer.day === today ? "today" : formatDay(answer.day)}` })),
  ];
  const first = answers[0];

  return (
    <details className={`review-row ${main.grade}`} open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)} data-note={row.noteId}>
      <summary className="fold-summary review-summary">
        <ChevronRight {...ICON} size={16} className="fold-chevron" />
        <span className="row-title">{row.title}</span>
        <span className={`grade-tag ${main.grade}`}>{GRADE_WORDS[main.grade]}</span>
        {ticked && <span className="grade-tag unclear">Unclear</span>}
        <span className="row-stem">
          {/* The folded row previews the words. The question's figure is in the open row below. */}
          <LessonMarkdown text={withoutFigures(main.written.question.stem)} inline />
        </span>
        {/* The answer's words come from the question's options, so they are Markdown with maths, like the stem. */}
        <span className="row-given">
          Your answer: <LessonMarkdown text={givenOf(main)} inline />
        </span>
      </summary>
      <div className="row-body">
        {answers.map(({ answer, heading }) => (
          <AnswerBlock
            key={answer.answerId}
            place={place}
            answer={answer}
            heading={heading}
            confirming={confirming === answer.answerId}
            busy={busy}
            onAskKeyWrong={() => setConfirming(answer.answerId)}
            onConfirmKeyWrong={(l) => onKeyWrong(answer.answerId, l)}
            onCancelKeyWrong={() => setConfirming(null)}
          />
        ))}
        {first === undefined ? null : (
          <p className="row-note-link">
            <button type="button" className="note-link" title="Opens the note in a window of its own" onClick={() => onOpenNote({ id: row.noteId, title: row.title })}>
              Open the note: {row.title}
            </button>
          </p>
        )}
        <div className="row-unclear">
          <label className="unclear-tick">
            <input
              type="checkbox"
              checked={ticked}
              onChange={(e) => onTick(row.noteId, e.target.checked, note)}
            />
            <span>Unclear</span>
          </label>
          <input
            type="text"
            className="unclear-note"
            aria-label={`What is unclear about ${row.title}? (optional)`}
            placeholder="What is unclear? (optional)"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (e.target.value.trim() !== "" && !ticked) onTick(row.noteId, true, e.target.value);
            }}
            onBlur={() => onTick(row.noteId, ticked, note)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </div>
        {line !== null && <p className="pre-tick-line">{line}</p>}
      </div>
    </details>
  );
}

/**
 * The words of the bar at the bottom of the review screen. What Continue does depends on the ticks (continueReview in the
 * sitting): with none ticked the sitting ends, so the button says that; with some ticked they go on to a conversation.
 */
export function continueWords(ticked: number): { count: string; button: string; working: string } {
  if (ticked === 0) return { count: "Nothing marked unclear", button: "Finish sitting", working: "Finishing…" };
  return { count: `${ticked} marked unclear`, button: "Continue", working: "Continuing…" };
}

interface ScreenProps {
  screen: ReviewScreen;
  busy: boolean;
  today: string;
  onTick: RowProps["onTick"];
  onKeyWrong: RowProps["onKeyWrong"];
  onContinue: () => void;
}

export function ReviewScreenView({ screen, busy, today, onTick, onKeyWrong, onContinue }: ScreenProps): ReactElement {
  const press = usePressed<"continue">(`review-end-screen/${screen.sessionId}`, busy);
  /** Continue, from the button or from Enter: the button shows the work in place. */
  const continueNow = (): void => {
    if (busy) return;
    press.press("continue");
    onContinue();
  };
  useAnswerKeys({ main: continueNow });
  // Count only rows still on the screen. Removing a bad question can take a ticked row with it.
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const checked = (row: ReviewRow) => ticks.get(row.noteId) ?? row.ticked;
  const count = [...screen.carried, ...screen.rows].filter(checked).length;
  const tick: ScreenProps["onTick"] = (noteId, ticked, note) => {
    setTicks((now) => new Map(now).set(noteId, ticked));
    onTick(noteId, ticked, note);
  };
  const words = continueWords(count);
  const empty = screen.rows.length === 0 && screen.carried.length === 0;
  // The note a row's link opened, in its window. The window is this page's: it closes when the page is left.
  const [note, setNote] = useState<{ win: Window; of: StudyNote } | null>(null);
  const noteWin = useRef<Window | null>(null);
  noteWin.current = note?.win ?? null;
  useEffect(() => () => noteWin.current?.close(), []);
  /** Opens a row's note in the note window, which is opened first when it is not open yet. */
  const openNote = (of: StudyNote): void => {
    const open = noteWin.current;
    const win = open !== null && !open.closed ? open : openNoteWindow();
    if (win === null) return;
    win.focus();
    setNote({ win, of });
  };
  // Restore an open dispute ahead of Continue without moving the saved scroll position.
  const screenBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const screen = screenBox.current;
    if (screen === null) return;
    const draft = ".review-row[open] .key-wrong-confirm input:enabled";
    moveFocusInto(screen, screen.querySelector(draft) ? draft : ".review-continue .primary:enabled, .page-message .primary:enabled");
  }, [empty]);
  const rows = (list: readonly ReviewRow[]): ReactElement[] =>
    list.map((r) => (
      <RowView
        key={`${r.noteId}-${(r.current ?? (r.earlier[0] as ReviewedAnswer)).answerId}`}
        sessionId={screen.sessionId}
        row={{ ...r, ticked: checked(r) }}
        busy={busy}
        today={today}
        onTick={tick}
        onKeyWrong={onKeyWrong}
        onOpenNote={openNote}
      />
    ));
  const misses = screen.rows.filter((r) => (r.current as ReviewedAnswer).grade !== "pass").length;
  const proceed = (
    <WorkButton className="primary" working={press.working("continue")} workingLabel={words.working} tick={false} disabled={busy} aria-keyshortcuts={shortcutOf("Enter")} onClick={continueNow}>
      {words.button}
      <KeyChip keys="Enter" />
    </WorkButton>
  );
  return (
    <div className={empty ? "review-empty" : "review-screen"} ref={screenBox}>
      {screen.rows.length > 0 && (
        <p className="review-lead">
          You answered {screen.rows.length} {screen.rows.length === 1 ? "question" : "questions"}{misses === 0 ? " and got every one right." : "."}
        </p>
      )}
      {screen.carried.length > 0 && (
        <section className="review-section tray-section" aria-label="From before">
          <h2 className="tray-head">
            <span>From before<Count n={screen.carried.length} /></span>
          </h2>
          <div className="tray">{rows(screen.carried)}</div>
        </section>
      )}
      {screen.rows.length > 0 && (
        <section className="review-section tray-section" aria-label="This sitting">
          <h2 className="tray-head">This sitting</h2>
          <div className="tray">{rows(screen.rows)}</div>
        </section>
      )}
      {empty ? <PageMessage title="No answers left to review."><div className="button-row">{proceed}</div></PageMessage> : <div className="review-continue bottom-bar action-row">
        <div className="review-continue-text row-start">
          <p className="review-count" role="status">
            {words.count}
          </p>
          <p className="muted">Unclear answers go on to a conversation. The rest are done.</p>
        </div>
        {/* With a row ticked, Continue starts a conversation: the model it runs on is named beside the button, with the menu that changes it first. */}
        {count > 0 && <ModelMenu job="probe" lead="Teacher:" drop="up" note="The conversation uses this model. It is the same setting as Probing conversation in Settings." />}
        {proceed}
      </div>}
      {note !== null && <NoteWindow win={note.win} notes={[note.of]} onClosed={() => setNote(null)} />}
    </div>
  );
}
