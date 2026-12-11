// An inline question (M22.3): a practice question inside a lesson, in a format code grades
// (choose one, choose all that apply, put in order). The feedback was written ahead with the
// lesson, so it shows at once on answering. "I don't know" is on every question: a miss
// that shows the answer and why. Nothing here feeds a recall record. Review's review screen shows its answered
// questions with the same component, so it also draws a match question (a lesson never asks one) once answered.
// A question waiting for its answer listens for the answer keys (M5): 1 to 9 pick, 0 is "I don't know", Enter checks.
import type { ReactElement } from "react";
import { gradeResponse, type Question, type Response } from "../../shared/lesson.ts";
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
  /** The user's answer, or undefined while the question waits for one. */
  response: Response | undefined;
  onAnswer: (response: Response) => void;
  index: CiteIndex;
  /** This question's place among the lesson's questions, for its label ("Question 2 of 3"). */
  number?: number;
  total?: number;
  /**
   * The app's name for this question, such as "lesson/412/q2". What the user has picked but not yet checked is kept under it
   * (lasting.ts), so leaving the lesson and coming back shows it. With no name the block keeps the pick itself.
   */
  name?: string | undefined;
}

export function QuestionBlockView({ question, response, onAnswer, index, number, total, name }: Props) {
  const answered = response !== undefined;
  const graded = answered ? gradeResponse(question, response) : undefined;
  const body = question.body;
  return (
    <section
      className={`lesson-block question-block role-block role-question ${graded === undefined ? "open" : graded.correct ? "right" : "missed"}`}
      data-question={question.id}
      aria-label="Question"
    >
      <BoxLabel label={number === undefined || total === undefined ? "Question" : `Question ${number} of ${total}`} />
      <LessonMarkdown text={question.stem} />
      {body.format === "pick" && <PickForm question={question} body={body} response={response} onAnswer={onAnswer} name={name} />}
      {body.format === "select_all" && <SelectForm question={question} body={body} response={response} onAnswer={onAnswer} name={name} />}
      {body.format === "order" && <OrderForm question={question} body={body} response={response} onAnswer={onAnswer} name={name} />}
      {body.format === "match" && <MatchAnswer body={body} response={response} />}
      {graded !== undefined && (
        <div className="question-after">
          <Verdict correct={graded.correct} idk={graded.idk} />
          {body.format === "pick" && <PickFeedback body={body} response={response} correct={graded.correct} />}
          {body.format === "select_all" && <SelectFeedback body={body} response={response} />}
          {body.format === "order" && <OrderFeedback body={body} correct={graded.correct} />}
          {body.format === "match" && <MatchFeedback body={body} correct={graded.correct} />}
          {graded.idk && (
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

function Verdict({ correct, idk }: { correct: boolean; idk: boolean }): ReactElement {
  return (
    <p className="verdict" role="status">
      {correct ? "Right." : idk ? "No problem. Here is the answer." : "Not quite."}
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
  response: Response | undefined;
  onAnswer: (response: Response) => void;
  /** The app's name for the question; see Props. */
  name: string | undefined;
}

/** No option chosen yet, as one value, so a form with nothing chosen reads the same set each time it is drawn. */
const NONE_CHOSEN: ReadonlySet<string> = new Set();

// ---- Choose one -------------------------------------------------------------------------

function PickForm({ question, body, response, onAnswer, name }: FormProps<"pick">) {
  const [choice, setChoice] = useLastingIfNamed<string | null>(name, null);
  const locked = response !== undefined;
  const chosen = response?.kind === "pick" ? response.choice : choice;
  useAnswerKeys(
    locked
      ? null
      : {
          option: (n) => {
            const option = body.options[n - 1];
            if (option !== undefined) setChoice(option.id);
          },
          idk: () => onAnswer({ kind: "idk" }),
          main: () => choice !== null && onAnswer({ kind: "pick", choice }),
        },
  );
  return (
    <div className="choices" role="radiogroup">
      {body.options.map((o, i) => {
        const state = locked ? (o.right ? "key" : o.id === chosen ? "wrong" : "") : "";
        return (
          <label key={o.id} className={`choice ${state} ${o.id === chosen ? "chosen" : ""}`}>
            <input type="radio" name={`pick-${question.id}`} checked={o.id === chosen} disabled={locked} aria-keyshortcuts={!locked && i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => setChoice(o.id)} />
            <span className="choice-text">
              <LessonMarkdown text={o.text} inline />
            </span>
            {state === "key" && <span className="choice-flag">The answer</span>}
            {state === "wrong" && <span className="choice-flag">Your choice</span>}
            {!locked && i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
          </label>
        );
      })}
      {!locked && (
        <Actions
          canCheck={choice !== null}
          onCheck={() => choice !== null && onAnswer({ kind: "pick", choice })}
          onIdk={() => onAnswer({ kind: "idk" })}        />
      )}
    </div>
  );
}

function PickFeedback({ body, response, correct }: { body: Body<"pick">; response: Response | undefined; correct: boolean }) {
  const picked = response?.kind === "pick" ? body.options.find((o) => o.id === response.choice) : undefined;
  const key = body.options.find((o) => o.right);
  return (
    <>
      {picked !== undefined && <LessonMarkdown text={picked.feedback} />}
      {!correct && key !== undefined && (
        <p className="the-answer">
          The answer: <LessonMarkdown text={key.text} inline />
        </p>
      )}
    </>
  );
}

// ---- Choose all that apply ---------------------------------------------------------------

function SelectForm({ question, body, response, onAnswer, name }: FormProps<"select_all">) {
  const [chosen, setChosen] = useLastingIfNamed<ReadonlySet<string>>(name, NONE_CHOSEN);
  const locked = response !== undefined;
  const shown = response?.kind === "select_all" ? new Set(response.chosen) : chosen;
  const toggle = (id: string): void => setChosen(withFlipped(chosen, id));
  useAnswerKeys(
    locked
      ? null
      : {
          option: (n) => {
            const item = body.items[n - 1];
            if (item !== undefined) setChosen((now) => withFlipped(now, item.id));
          },
          idk: () => onAnswer({ kind: "idk" }),
          main: () => chosen.size > 0 && onAnswer({ kind: "select_all", chosen: [...chosen] }),
        },
  );
  return (
    <div className="choices">
      {!stemSaysChooseAll(question.stem) && <p className="hint">Choose all that apply.</p>}
      {body.items.map((item, i) => {
        const state = locked ? (item.in ? "key" : shown.has(item.id) ? "wrong" : "") : "";
        return (
          <label key={item.id} className={`choice ${state} ${shown.has(item.id) ? "chosen" : ""}`}>
            <input type="checkbox" checked={shown.has(item.id)} disabled={locked} aria-keyshortcuts={!locked && i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => toggle(item.id)} />
            <span className="choice-text">
              <LessonMarkdown text={item.text} inline />
            </span>
            {state === "key" && <span className="choice-flag">Belongs</span>}
            {state === "wrong" && <span className="choice-flag">Does not belong</span>}
            {!locked && i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
          </label>
        );
      })}
      {!locked && (
        <Actions
          canCheck={chosen.size > 0}
          onCheck={() => onAnswer({ kind: "select_all", chosen: [...chosen] })}
          onIdk={() => onAnswer({ kind: "idk" })}        />
      )}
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

function SelectFeedback({ body, response }: { body: Body<"select_all">; response: Response | undefined }) {
  const chosen = new Set(response?.kind === "select_all" ? response.chosen : []);
  const gaveUp = response?.kind === "idk";
  return (
    <ul className="item-whys">
      {body.items.map((item) => {
        const picked = chosen.has(item.id);
        const mark = gaveUp ? (item.in ? "It belongs" : "It does not belong") : item.in ? (picked ? "Right: it belongs" : "Missed: it belongs") : picked ? "Wrong: it does not belong" : "Rightly left out";
        return (
          <li key={item.id} className={gaveUp || item.in === picked ? "ok" : "off"}>
            <strong>
              <LessonMarkdown text={item.text} inline />
            </strong>
            <span className="item-mark"> — {mark}.</span> <LessonMarkdown text={item.why} inline />
          </li>
        );
      })}
    </ul>
  );
}

// ---- Put in order ---------------------------------------------------------------------------

function OrderForm({ body, response, onAnswer, name }: FormProps<"order">) {
  const [order, setOrder] = useLastingIfNamed<string[]>(
    name,
    body.pieces.map((p) => p.id),
  );
  const locked = response !== undefined;
  const shown = response?.kind === "order" ? response.order : order;
  const text = (id: string): string => body.pieces.find((p) => p.id === id)?.text ?? id;
  useAnswerKeys(locked ? null : { idk: () => onAnswer({ kind: "idk" }), main: () => onAnswer({ kind: "order", order }) });
  return (
    <div className="choices">
      <OrderList order={shown} text={text} movable={!locked} onOrder={setOrder} />
      {!locked && <Actions canCheck onCheck={() => onAnswer({ kind: "order", order })} onIdk={() => onAnswer({ kind: "idk" })} />}
    </div>
  );
}

function OrderFeedback({ body, correct }: { body: Body<"order">; correct: boolean }) {
  const text = (id: string): string => body.pieces.find((p) => p.id === id)?.text ?? id;
  return (
    <>
      <LessonMarkdown text={correct ? body.feedback.right : body.feedback.wrong} />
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

function MatchFeedback({ body, correct }: { body: Body<"match">; correct: boolean }) {
  return <LessonMarkdown text={correct ? body.feedback.right : body.feedback.wrong} />;
}
