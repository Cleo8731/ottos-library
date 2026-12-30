// An inline question (M22.3): a practice question inside a lesson, in a format code grades
// (choose one, choose all that apply, put in order). After a wrong answer the user may try again, up to MOST_TRIES answers in
// all (the user, 2026-12-15): a wrong pick is crossed out with its hint, a wrong tick of choose all that apply is crossed out with
// why it does not belong (the ticks that belong stay, and a line says how many more belong), and no answer can be given twice.
// Only the first try counts wherever the app judges what the user knows; the page still says "Right" after a later right try.
// The feedback written ahead with the lesson shows once the question is done. "I don't know" is on every try: it ends the
// question and shows the answer and why. Nothing here feeds a recall record. Review's review screen shows its answered questions
// with the same component (one try, no `later`), so it also draws a match question (a lesson never asks one) once answered.
// A question waiting for an answer listens for the answer keys (M5): 1 to 9 pick, 0 is "I don't know", Enter checks.
import type { ReactElement } from "react";
import { gradeResponse, isSettled, MOST_TRIES, sameResponse, triedSoFar, triesOf, type Question, type Response, type SavedAnswer, type TriedSoFar } from "../../shared/lesson.ts";
import { stemSaysChooseAll } from "../../shared/question-words.ts";
import { MOST_NUMBERED, shortcutOf, useAnswerKeys } from "../answer-keys.ts";
import { KeyChip } from "../KeyChip.tsx";
import { useLastingIfNamed } from "../lasting.ts";
import { BoxLabel } from "./blocks.tsx";
import { AnswerFrom } from "./Cites.tsx";
import { citesOf, type CiteIndex } from "./citations.ts";
import { LessonMarkdown } from "./LessonMarkdown.tsx";
import { OrderList } from "./OrderList.tsx";

type Body<F extends Question["body"]["format"]> = Extract<Question["body"], { format: F }>;

interface Props {
  question: Question;
  /** The user's answer with every try so far, or undefined while the question waits for its first. */
  response: SavedAnswer | undefined;
  onAnswer: (answer: SavedAnswer) => void;
  index: CiteIndex;
  /** Whether the line that says how the answer went is shown. Review's answers have it in the heading over them. */
  showVerdict?: boolean;
  /** This question's place among the lesson's questions, for its label ("Question 2 of 3"). */
  number?: number;
  total?: number;
  /**
   * The app's name for this question, such as "lesson/412/q2". What the user has picked but not yet checked is kept under it
   * (lasting.ts), so leaving the lesson and coming back shows it. With no name the block keeps the pick itself.
   */
  name?: string | undefined;
}

export function QuestionBlockView({ question, response, onAnswer, index, number, total, name, showVerdict = true }: Props) {
  const tries = response === undefined ? [] : triesOf(response);
  const open = !isSettled(question, response);
  const last = tries.at(-1);
  const graded = !open && last !== undefined ? gradeResponse(question, last) : undefined;
  // A first try is saved with an empty list of later tries, which marks a question that gives more than one; each later try is
  // added after the ones before.
  const onTry = (r: Response): void => onAnswer(response === undefined ? { ...r, later: [] } : { ...response, later: [...(response.later ?? []), r] });
  const seen = triedSoFar(question, tries);
  const form = { question, tries, seen, several: response?.later !== undefined, open, onTry, name };
  const body = question.body;
  // Once the question is done, each piece the writer wrote has one place (the user, 2026-12-21): a wrong option the learner tried
  // shows its feedback beside it, a choose-all item its why beside it; under the verdict comes the key's feedback after a right answer,
  // the order question's own feedback after a wrong order, and the explanation (the answer and the short way to it) when the learner
  // ended without the answer: after "I don't know", and after a last wrong pick. "I don't know" is not a miss, so the box takes a
  // neutral look ("revealed"); it still counts as not right everywhere else.
  const explained = graded !== undefined && (graded.idk || (body.format === "pick" && !graded.correct));
  const look = graded === undefined ? "open" : graded.correct ? "right" : graded.idk ? "revealed" : "missed";
  return (
    <section className={`lesson-block question-block role-block role-question ${look}`} data-question={question.id} aria-label="Question">
      <BoxLabel label={number === undefined || total === undefined ? "Question" : `Question ${number} of ${total}`} />
      <LessonMarkdown text={question.stem} />
      {body.format === "pick" && <PickForm {...form} body={body} />}
      {body.format === "select_all" && <SelectForm {...form} body={body} />}
      {body.format === "order" && <OrderForm {...form} body={body} />}
      {body.format === "match" && <MatchAnswer body={body} response={last} />}
      {graded !== undefined && last !== undefined && (
        <div className="question-after">
          {showVerdict && <Verdict correct={graded.correct} idk={graded.idk} onTry={tries.length} />}
          {body.format === "pick" && graded.correct && <PickFeedback body={body} />}
          {body.format === "order" && <OrderFeedback body={body} correct={graded.correct} idk={graded.idk} />}
          {body.format === "match" && !graded.idk && (graded.correct ? <RightFeedback text={body.feedback.right} /> : <LessonMarkdown text={body.feedback.wrong} />)}
          {explained && (
            <div className="explanation">
              <LessonMarkdown text={question.explanation} />
            </div>
          )}
          <AnswerFrom cites={citesOf(question.source, index)} />
        </div>
      )}
    </section>
  );
}

/**
 * Feedback for a right answer with its own opening verdict taken off ("Right. 4 equations give 4 rows" is "4 equations give 4
 * rows"), since the line above it already says "Right." (the user, 2026-12-21). Only a verdict word followed by punctuation or a
 * dash is taken, so "Right angles …" stays; a small letter left at the start is made a capital.
 */
export function withoutVerdict(feedback: string): string {
  const rest = feedback.replace(/^\s*(\*\*)?(right|correct|yes|exactly)(\*\*)?\s*([.!:,;]|\s[—–-])(\*\*)?\s*/i, "");
  if (rest === feedback || rest === "") return feedback;
  return rest[0]!.toUpperCase() + rest.slice(1);
}

const TRY_WORDS = ["first", "second", "third", "fourth", "fifth"];

function Verdict({ correct, idk, onTry }: { correct: boolean; idk: boolean; onTry: number }): ReactElement {
  const right = onTry > 1 ? `Right, on your ${TRY_WORDS[onTry - 1] ?? `${onTry}th`} try.` : "Right.";
  return (
    <p className="verdict" role="status">
      {correct ? right : idk ? "Here is the answer." : "Not quite."}
    </p>
  );
}

/**
 * The line under a question after a wrong try that leaves it open: what the try showed, and how many tries are left. Choose all
 * that apply may still end sooner, with its answer shown, once every item that does not belong has been ticked and crossed out.
 */
function TryAgain({ left, more }: { left: number; more?: string }): ReactElement {
  return (
    <p className="try-again" role="status">
      Not quite.{more === undefined ? "" : ` ${more}`} {left} {left === 1 ? "try" : "tries"} left.
    </p>
  );
}

/** The row under a question that has not been answered: "I don't know" and then Check at the right. */
function Actions({ onCheck, canCheck, onIdk }: { onCheck: () => void; canCheck: boolean; onIdk: () => void }): ReactElement {
  return (
    <div className="question-actions action-row">
      <button type="button" className="lesson-button quiet" aria-keyshortcuts={shortcutOf("0")} onClick={onIdk}>
        I don't know
        <KeyChip keys="0" />
      </button>
      <button type="button" className="lesson-button primary" disabled={!canCheck} aria-keyshortcuts={shortcutOf("Enter")} onClick={onCheck}>
        Check
        <KeyChip keys="Enter" />
      </button>
    </div>
  );
}

interface FormProps<F extends Question["body"]["format"]> {
  question: Question;
  body: Body<F>;
  /** Every try so far, first to last. */
  tries: readonly Response[];
  /** What the wrong tries have shown. */
  seen: TriedSoFar;
  /** The question gives more than one try (a lesson's); a Review answer has one. */
  several: boolean;
  /** The question waits for a try. */
  open: boolean;
  onTry: (response: Response) => void;
  /** The app's name for the question; see Props. */
  name: string | undefined;
}

/**
 * What the app says about one choice, once there is something to say: its feedback, its why or a hint. It is a part of its own under
 * the choice, never inside the choice's words, so what was asked reads apart from what is explained (design rules, section 2).
 */
function ChoiceWhy({ text }: { text: string }): ReactElement {
  return (
    <span className="choice-why">
      <LessonMarkdown text={text} inline />
    </span>
  );
}

/** No option chosen yet, as one value, so a form with nothing chosen reads the same set each time it is drawn. */
const NONE_CHOSEN: ReadonlySet<string> = new Set();

// ---- Choose one -------------------------------------------------------------------------

function PickForm({ question, body, tries, seen, several, open, onTry, name }: FormProps<"pick">) {
  const [picked, setPicked] = useLastingIfNamed<string | null>(name, null);
  const last = tries.at(-1);
  // A pick of an option crossed out by a wrong try is no pick.
  const choice = picked !== null && seen.ruledOut.has(picked) ? null : picked;
  const chosen = open ? choice : last?.kind === "pick" ? last.choice : null;
  // Each wrong try crosses out a wrong option, and the question ends once only the answer is left, so the tries left are no more
  // than the wrong options not yet crossed out.
  const wrongLeft = body.options.filter((o) => !o.right && !seen.ruledOut.has(o.id)).length;
  const check = (): void => {
    if (choice === null) return;
    onTry({ kind: "pick", choice });
    setPicked(null);
  };
  useAnswerKeys(
    open
      ? {
          option: (n) => {
            const option = body.options[n - 1];
            if (option !== undefined && !seen.ruledOut.has(option.id)) setPicked(option.id);
          },
          idk: () => onTry({ kind: "idk" }),
          main: check,
        }
      : null,
  );
  return (
    <div className="choices" role="radiogroup">
      {body.options.map((o, i) => {
        const out = seen.ruledOut.has(o.id);
        const state = open ? (out ? "wrong" : "") : o.right ? "key" : out || o.id === chosen ? "wrong" : "";
        const usable = open && !out;
        // While tries are left, a crossed-out option shows its hint; once the question is done, each wrong option the learner tried
        // shows its feedback in the hint's place, and the options they never chose show nothing more.
        const beside = open ? (out ? o.hint : undefined) : !o.right && (out || o.id === chosen) ? o.feedback : undefined;
        return (
          <label key={o.id} className={`choice ${state} ${o.id === chosen ? "chosen" : ""}`}>
            <input type="radio" name={`pick-${question.id}`} checked={o.id === chosen} disabled={!usable} aria-keyshortcuts={usable && i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => setPicked(o.id)} />
            <span className="choice-text">
              <LessonMarkdown text={o.text} inline />
            </span>
            {state === "key" && <span className="choice-flag">The answer</span>}
            {state === "wrong" && <span className="choice-flag">{several ? "Not this one" : "Your choice"}</span>}
            {usable && i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
            {beside !== undefined && <ChoiceWhy text={beside} />}
          </label>
        );
      })}
      {open && tries.length > 0 && <TryAgain left={Math.min(MOST_TRIES - tries.length, wrongLeft)} />}
      {open && <Actions canCheck={choice !== null} onCheck={check} onIdk={() => onTry({ kind: "idk" })} />}
    </div>
  );
}

/** Under a right pick: the key's feedback, what decides it. A miss shows the explanation instead, and the key is marked in place. */
function PickFeedback({ body }: { body: Body<"pick"> }) {
  const key = body.options.find((o) => o.right);
  return key === undefined ? null : <RightFeedback text={key.feedback} />;
}

/** Some saved answers have just the same verdict as the line above them. */
function RightFeedback({ text }: { text: string }) {
  return /^right[.!]?$/i.test(text.trim()) ? null : <LessonMarkdown text={withoutVerdict(text)} />;
}

// ---- Choose all that apply ---------------------------------------------------------------

function SelectForm({ question, body, tries, seen, open, onTry, name }: FormProps<"select_all">) {
  const [own, setOwn] = useLastingIfNamed<ReadonlySet<string>>(name, NONE_CHOSEN);
  const last = tries.at(-1);
  const fixed = (id: string): boolean => seen.ruledOut.has(id) || seen.belong.has(id);
  // While the question is open, the ticks are the items known to belong and the user's own, never a crossed-out one.
  const ticks: ReadonlySet<string> = open ? new Set([...seen.belong, ...[...own].filter((id) => !fixed(id))]) : new Set(last?.kind === "select_all" ? last.chosen : []);
  const gaveUp = !open && last?.kind === "idk";
  const given: Response = { kind: "select_all", chosen: [...ticks] };
  const canCheck = ticks.size > 0 && !tries.some((t) => sameResponse(t, given));
  const check = (): void => {
    if (!canCheck) return;
    onTry(given);
    setOwn(NONE_CHOSEN);
  };
  const toggle = (id: string): void => {
    if (!fixed(id)) setOwn((now) => withFlipped(now, id));
  };
  useAnswerKeys(
    open
      ? {
          option: (n) => {
            const item = body.items[n - 1];
            if (item !== undefined) toggle(item.id);
          },
          idk: () => onTry({ kind: "idk" }),
          main: check,
        }
      : null,
  );
  return (
    <div className="choices">
      {!stemSaysChooseAll(question.stem) && <p className="hint">Choose all that apply.</p>}
      {body.items.map((item, i) => {
        const out = seen.ruledOut.has(item.id);
        const state = open ? (out ? "wrong" : seen.belong.has(item.id) ? "key" : "") : item.in ? "key" : out || ticks.has(item.id) ? "wrong" : "";
        const usable = open && !fixed(item.id);
        // Once the question is done every item shows its why in place, and an item that belongs but was left unticked says so.
        const missed = !open && item.in && !ticks.has(item.id) && !gaveUp;
        return (
          <label key={item.id} className={`choice ${state} ${ticks.has(item.id) ? "chosen" : ""}`}>
            <input type="checkbox" checked={ticks.has(item.id)} disabled={!usable} aria-keyshortcuts={usable && i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => toggle(item.id)} />
            <span className="choice-text">
              <LessonMarkdown text={item.text} inline />
            </span>
            {state === "key" && <span className="choice-flag">{missed ? "Missed" : "Belongs"}</span>}
            {/* Rightly left alone, it says so too, in the quiet ink: every item's flag then answers the question asked of it. */}
            {(state === "wrong" || (!open && state === "")) && <span className="choice-flag">Does not belong</span>}
            {usable && i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
            {(!open || out) && <ChoiceWhy text={item.why} />}
          </label>
        );
      })}
      {open && tries.length > 0 && <TryAgain left={MOST_TRIES - tries.length} more={`${seen.missing} more ${seen.missing === 1 ? "belongs" : "belong"}.`} />}
      {open && <Actions canCheck={canCheck} onCheck={check} onIdk={() => onTry({ kind: "idk" })} />}
    </div>
  );
}

/** A copy of the set with `id` taken out if it was in, put in if it was not. */
function withFlipped(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

// ---- Put in order ---------------------------------------------------------------------------

function OrderForm({ body, tries, open, onTry, name }: FormProps<"order">) {
  const [order, setOrder] = useLastingIfNamed<string[]>(
    name,
    body.pieces.map((p) => p.id),
  );
  const last = tries.at(-1);
  const shown = !open && last?.kind === "order" ? last.order : order;
  const text = (id: string): string => body.pieces.find((p) => p.id === id)?.text ?? id;
  // An order already tried cannot be checked again; after a wrong try the pieces stay as they were, for the user to move.
  const canCheck = !tries.some((t) => sameResponse(t, { kind: "order", order }));
  const check = (): void => {
    if (canCheck) onTry({ kind: "order", order });
  };
  useAnswerKeys(open ? { idk: () => onTry({ kind: "idk" }), main: check } : null);
  return (
    <div className="choices">
      <OrderList order={shown} text={text} movable={open} onOrder={setOrder} />
      {open && tries.length > 0 && <TryAgain left={MOST_TRIES - tries.length} />}
      {open && <Actions canCheck={canCheck} onCheck={check} onIdk={() => onTry({ kind: "idk" })} />}
    </div>
  );
}

/** Under an order question: its right-order feedback, or after a wrong order its wrong-order feedback and the right order; after "I don't know" only the right order, as the explanation follows. */
function OrderFeedback({ body, correct, idk }: { body: Body<"order">; correct: boolean; idk: boolean }) {
  const text = (id: string): string => body.pieces.find((p) => p.id === id)?.text ?? id;
  return (
    <>
      {!idk && (correct ? <RightFeedback text={body.feedback.right} /> : <LessonMarkdown text={body.feedback.wrong} />)}
      {!correct && (
        <div className="right-order">
          <p className="the-answer">The right order:</p>
          <ol>
            {body.key.map((id) => (
              <li key={id}>
                <LessonMarkdown text={text(id)} inline />
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

// ---- Pair each item (Review only) ------------------------------------------------------------

/** An answered match question: each left item with the right item the user paired it with, and the right one where they differ. */
function MatchAnswer({ body, response }: { body: Body<"match">; response: Response | undefined }) {
  const given = response?.kind === "match" ? response.pairs : undefined;
  const text = (id: string | undefined): string => body.right.find((r) => r.id === id)?.text ?? "";
  return (
    <ul className="match-list">
      {body.left.map((l) => {
        const picked = given?.[l.id];
        const right = body.key[l.id];
        const state = response === undefined ? "" : picked === right ? "key" : given === undefined ? "" : "wrong";
        return (
          <li key={l.id} className={`choice match-pair ${state}`}>
            <span className="match-left">
              <LessonMarkdown text={l.text} inline />
            </span>
            <span className="match-arrow" aria-hidden="true">
              →
            </span>
            <span className="match-right">
              {given !== undefined && <LessonMarkdown text={text(picked) === "" ? "(nothing)" : text(picked)} inline />}
              {given === undefined && response !== undefined && <LessonMarkdown text={text(right)} inline />}
              {/* The right partner sits under the user's pick, inside the same column, so a long answer never squeezes the pick. */}
              {state === "wrong" && (
                <span className="choice-flag match-key">
                  The answer: <LessonMarkdown text={text(right)} inline />
                </span>
              )}
            </span>
            {state === "key" && <span className="choice-flag">Right</span>}
          </li>
        );
      })}
    </ul>
  );
}
