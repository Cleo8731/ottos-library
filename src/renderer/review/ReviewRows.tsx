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
import { buildCiteIndex } from "../learn/citations.ts";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { QuestionBlockView } from "../learn/QuestionBlock.tsx";
import { givenInWords } from "../../shared/question-words.ts";
import type { StudyNote } from "../../shared/practice-item.ts";
import type { PreTick, ReviewedAnswer, ReviewRow, ReviewScreen } from "../../shared/review-session.ts";
import { ICON } from "../icons.tsx";
import { ModelMenu } from "../ModelMenu.tsx";
import { NoteWindow, openNoteWindow } from "../practice/NoteWindow.tsx";
import { usePressed, WorkButton } from "../WorkButton.tsx";
import { formatDay } from "../goals/format-day.ts";
import { questionFigures, withoutFigures } from "../../shared/figures.ts";
import { FiguresOf } from "../figures/FiguresOf.tsx";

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

interface AnswerProps {
  answer: ReviewedAnswer;
  /** Label above an earlier answer: "Earlier miss, 12 December". */
  heading?: string | undefined;
  /** The answer being confirmed as having a wrong key, if this one. */
  confirming: boolean;
  busy: boolean;
  onAskKeyWrong: () => void;
  onConfirmKeyWrong: (line: string) => void;
  onCancelKeyWrong: () => void;
}

/** One answered question as it was shown, now with its grade, feedback and [1] citation, and "The key is wrong". */
function AnswerBlock({ answer, heading, confirming, busy, onAskKeyWrong, onConfirmKeyWrong, onCancelKeyWrong }: AnswerProps): ReactElement {
  const [line, setLine] = useState("");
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
        <QuestionBlockView question={question} response={answer.response} onAnswer={() => undefined} index={index} />
      </FiguresOf>
      {confirming ? (
        <div className="key-wrong-confirm" role="group" aria-label="Confirm: the key is wrong">
          <p>
            Take this answer out? It will not count for your memory record, the question is dropped for good, and a new one is written. You can say what was wrong.
          </p>
          <input type="text" aria-label="What was wrong with the key (optional)" placeholder="What was wrong? (optional)" value={line} onChange={(e) => setLine(e.target.value)} />
          <div className="key-wrong-actions button-row">
            <button type="button" className="quiet" disabled={busy} onClick={() => onConfirmKeyWrong(line)}>
              Take it out
            </button>
            <button type="button" className="quiet" disabled={busy} onClick={onCancelKeyWrong}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <p className="key-wrong-line">
          <button type="button" className="key-wrong-button" disabled={busy} onClick={onAskKeyWrong}>
            The key is wrong
          </button>
        </p>
      )}
    </div>
  );
}

interface RowProps {
  row: ReviewRow;
  busy: boolean;
  today: string;
  onTick: (noteId: string, ticked: boolean, note: string) => void;
  onKeyWrong: (answerId: number, line: string) => void;
  onOpenNote: (note: StudyNote) => void;
}

/** One concept's row. A miss is open; a pass is folded to its stem and answer, which an open row shows in full below instead. */
export function RowView({ row, busy, today, onTick, onKeyWrong, onOpenNote }: RowProps): ReactElement {
  const [ticked, setTicked] = useState(row.ticked);
  const [note, setNote] = useState(row.note);
  const [confirming, setConfirming] = useState<number | null>(null);
  const main = row.current ?? (row.earlier[0] as ReviewedAnswer);
  const miss = main.grade !== "pass";
  const tag = row.current === null ? "Carried" : GRADE_WORDS[main.grade];
  const line = ticked ? (row.preTick === null ? null : PRE_TICK_LINES[row.preTick]) : null;
  const answers: { answer: ReviewedAnswer; heading?: string }[] = [
    ...(row.current === null ? [] : [{ answer: row.current }]),
    ...row.earlier.map((answer) => ({ answer, heading: `${answer.grade === "pass" ? "Earlier answer, ticked" : "Earlier miss"}, ${answer.day === today ? "today" : formatDay(answer.day)}` })),
  ];
  const first = answers[0];

  return (
    <details className={`review-row ${miss ? "miss" : "pass"}`} open={miss} data-note={row.noteId}>
      <summary className="fold-summary review-summary">
        <ChevronRight {...ICON} size={16} className="fold-chevron" />
        <span className="row-title">{row.title}</span>
        <span className={`grade-tag ${main.grade}`}>{tag}</span>
        {ticked && <span className="grade-tag unclear">Unclear</span>}
        <span className="row-stem">
          {/* The folded row is one line of words; the question's figure is in the open row below. */}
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
            answer={answer}
            heading={heading}
            confirming={confirming === answer.answerId}
            busy={busy}
            onAskKeyWrong={() => setConfirming(answer.answerId)}
            onConfirmKeyWrong={(l) => {
              setConfirming(null);
              onKeyWrong(answer.answerId, l);
            }}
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
              onChange={(e) => {
                setTicked(e.target.checked);
                onTick(row.noteId, e.target.checked, note);
              }}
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
              if (e.target.value.trim() !== "" && !ticked) setTicked(true);
            }}
            onBlur={() => onTick(row.noteId, ticked || note.trim() !== "", note)}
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
  // The rows that are ticked now: those that came ticked, then each change the user makes (a row tells the page as it changes).
  const [tickedRows, setTickedRows] = useState<ReadonlySet<string>>(() => new Set([...screen.carried, ...screen.rows].filter((r) => r.ticked).map((r) => r.noteId)));
  const tick: ScreenProps["onTick"] = (noteId, ticked, note) => {
    setTickedRows((now) => {
      const next = new Set(now);
      if (ticked) next.add(noteId);
      else next.delete(noteId);
      return next;
    });
    onTick(noteId, ticked, note);
  };
  const words = continueWords(tickedRows.size);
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
  // The screen opens with Continue focused, but not scrolled to: the user reads the rows first.
  const screenBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (screenBox.current !== null) moveFocusInto(screenBox.current, ".review-continue .primary:not(:disabled)");
  }, []);
  const rows = (list: readonly ReviewRow[]): ReactElement[] =>
    list.map((r) => <RowView key={`${r.noteId}-${(r.current ?? (r.earlier[0] as ReviewedAnswer)).answerId}`} row={r} busy={busy} today={today} onTick={tick} onKeyWrong={onKeyWrong} onOpenNote={openNote} />);
  const misses = screen.rows.filter((r) => (r.current as ReviewedAnswer).grade !== "pass").length;
  return (
    <div className="review-screen" ref={screenBox}>
      <p className="review-lead">
        {screen.rows.length === 0
          ? "Nothing was answered in this sitting. These are still open from before."
          : misses === 0
            ? `You answered ${screen.rows.length} ${screen.rows.length === 1 ? "question" : "questions"} and got every one right.`
            : `You answered ${screen.rows.length} ${screen.rows.length === 1 ? "question" : "questions"}.`}
      </p>
      {screen.carried.length > 0 && (
        <section className="review-section tray-section" aria-label="From before">
          <h2 className="tray-head">From before</h2>
          <div className="tray">{rows(screen.carried)}</div>
        </section>
      )}
      {screen.rows.length > 0 && (
        <section className="review-section tray-section" aria-label="This sitting">
          <h2 className="tray-head">This sitting</h2>
          <div className="tray">{rows(screen.rows)}</div>
        </section>
      )}
      <div className="review-continue bottom-bar action-row">
        <div className="review-continue-text row-start">
          <p className="review-count" role="status">
            {words.count}
          </p>
          <p className="muted">Rows you leave unticked are closed. Ticked rows go on to a conversation.</p>
        </div>
        {/* With a row ticked, Continue starts a conversation: the model it runs on is named beside the button, with the menu that changes it first. */}
        {tickedRows.size > 0 && <ModelMenu job="probe" lead="Teacher:" drop="up" note="The conversation uses this model. It is the same setting as Probing conversation in Settings." />}
        <WorkButton className="primary" working={press.working("continue")} workingLabel={words.working} tick={false} disabled={busy} aria-keyshortcuts={shortcutOf("Enter")} onClick={continueNow}>
          {words.button}
          <KeyChip keys="Enter" />
        </WorkButton>
      </div>
      {note !== null && <NoteWindow win={note.win} notes={[note.of]} onClosed={() => setNote(null)} />}
    </div>
  );
}
