// The answer forms of the quiz (RD-30): choose one, choose all that apply, put in order (steps dragged into place,
// OrderList.tsx), and pair each item (lines between two columns, MatchBoard.tsx). They draw only the question's words,
// so nothing in them can show the key; the draft the user builds becomes a response when they press Submit. The look
// is the lesson's (the `choices`, `choice` and `order-list` classes in learn.css).
import type { ReactElement } from "react";
import type { Response } from "../../shared/lesson.ts";
import type { QuizBody, QuizOption } from "../../shared/review-session.ts";
import { stemSaysChooseAll } from "../../shared/question-words.ts";
import { MOST_NUMBERED, shortcutOf } from "../answer-keys.ts";
import { KeyChip } from "../KeyChip.tsx";
import { LessonMarkdown } from "../learn/LessonMarkdown.tsx";
import { OrderList } from "../learn/OrderList.tsx";
import { MatchBoard } from "./MatchBoard.tsx";

/** What the user has built so far for the question on screen. */
export type Draft =
  | { kind: "pick"; choice: string | null }
  | { kind: "select_all"; chosen: string[] }
  | { kind: "order"; order: string[] }
  | { kind: "match"; pairs: Record<string, string> };

export function initialDraft(body: QuizBody): Draft {
  switch (body.format) {
    case "pick":
      return { kind: "pick", choice: null };
    case "select_all":
      return { kind: "select_all", chosen: [] };
    case "order":
      return { kind: "order", order: body.pieces.map((p) => p.id) };
    case "match":
      return { kind: "match", pairs: {} };
  }
}

/** Whether the draft can be submitted: something is chosen, and every item of a match has its partner. */
export function canSubmit(body: QuizBody, draft: Draft): boolean {
  if (body.format === "pick") return draft.kind === "pick" && draft.choice !== null;
  if (body.format === "select_all") return draft.kind === "select_all" && draft.chosen.length > 0;
  if (body.format === "match") return draft.kind === "match" && body.left.every((l) => (draft.pairs[l.id] ?? "") !== "");
  return true;
}

/** How many options the number keys reach in this question: the options of a choose-one or choose-all, none for the other formats. */
export function numberedCount(body: QuizBody): number {
  if (body.format === "pick") return Math.min(body.options.length, MOST_NUMBERED);
  if (body.format === "select_all") return Math.min(body.items.length, MOST_NUMBERED);
  return 0;
}

/** The draft after the user presses number key `n`: picks option n of a choose-one, turns option n of a choose-all on or off. The same draft when the question has no such option. */
export function draftAfterNumber(body: QuizBody, draft: Draft, n: number): Draft {
  if (n < 1 || n > numberedCount(body)) return draft;
  if (body.format === "pick" && draft.kind === "pick") return { kind: "pick", choice: (body.options[n - 1] as QuizOption).id };
  if (body.format === "select_all" && draft.kind === "select_all") {
    const id = (body.items[n - 1] as QuizOption).id;
    const next = new Set(draft.chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return { kind: "select_all", chosen: body.items.filter((i) => next.has(i.id)).map((i) => i.id) };
  }
  return draft;
}

/** The response the draft stands for, or null when it cannot be submitted yet. */
export function responseOf(body: QuizBody, draft: Draft): Response | null {
  if (!canSubmit(body, draft)) return null;
  if (draft.kind === "pick" && draft.choice !== null) return { kind: "pick", choice: draft.choice };
  if (draft.kind === "select_all") return { kind: "select_all", chosen: draft.chosen };
  if (draft.kind === "order") return { kind: "order", order: draft.order };
  if (draft.kind === "match") return { kind: "match", pairs: draft.pairs };
  return null;
}

interface Props {
  questionId: number;
  stem: string;
  body: QuizBody;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  disabled: boolean;
}

/** The form for the question's format. */
export function QuizForm({ questionId, stem, body, draft, onDraft, disabled }: Props): ReactElement {
  if (body.format === "pick" && draft.kind === "pick") {
    return (
      <div className="choices" role="radiogroup">
        {body.options.map((o, i) => (
          <label key={o.id} className={`choice ${o.id === draft.choice ? "chosen" : ""}`}>
            <input type="radio" name={`quiz-${questionId}`} checked={o.id === draft.choice} disabled={disabled} aria-keyshortcuts={i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => onDraft({ kind: "pick", choice: o.id })} />
            <span className="choice-text">
              <LessonMarkdown text={o.text} inline />
            </span>
            {i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
          </label>
        ))}
      </div>
    );
  }
  if (body.format === "select_all" && draft.kind === "select_all") {
    const chosen = new Set(draft.chosen);
    const toggle = (id: string): void => {
      const next = new Set(chosen);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      onDraft({ kind: "select_all", chosen: body.items.filter((i) => next.has(i.id)).map((i) => i.id) });
    };
    return (
      <div className="choices">
        {!stemSaysChooseAll(stem) && <p className="hint">Choose all that apply.</p>}
        {body.items.map((item, i) => (
          <label key={item.id} className={`choice ${chosen.has(item.id) ? "chosen" : ""}`}>
            <input type="checkbox" checked={chosen.has(item.id)} disabled={disabled} aria-keyshortcuts={i < MOST_NUMBERED ? shortcutOf(String(i + 1)) : undefined} onChange={() => toggle(item.id)} />
            <span className="choice-text">
              <LessonMarkdown text={item.text} inline />
            </span>
            {i < MOST_NUMBERED && <KeyChip keys={String(i + 1)} />}
          </label>
        ))}
      </div>
    );
  }
  if (body.format === "order" && draft.kind === "order") {
    return <OrderDraft pieces={body.pieces} order={draft.order} disabled={disabled} onOrder={(order) => onDraft({ kind: "order", order })} />;
  }
  if (body.format === "match" && draft.kind === "match") {
    return (
      <div className="choices">
        <MatchBoard left={body.left} right={body.right} pairs={draft.pairs} disabled={disabled} onPairs={(pairs) => onDraft({ kind: "match", pairs })} />
      </div>
    );
  }
  return <></>;
}

function OrderDraft({ pieces, order, disabled, onOrder }: { pieces: readonly QuizOption[]; order: readonly string[]; disabled: boolean; onOrder: (order: string[]) => void }) {
  const text = (id: string): string => pieces.find((p) => p.id === id)?.text ?? id;
  return (
    <div className="choices">
      <OrderList order={order} text={text} movable disabled={disabled} onOrder={onOrder} />
    </div>
  );
}
