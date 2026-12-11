// What a lesson is (M22, M22.1), as the window shows it and the study record keeps it.
// The Teacher writes the lesson as blocks; code checks it, shuffles the answer options and
// looks up each cited claim's passage, and the result is this `Lesson`. It is saved as it
// was shown, so these types and functions are shared by the main process (which checks and
// stores a lesson) and the window (which draws it and grades the inline questions).
// Nothing here touches the disk.
import type { Claim } from "./claims.ts";

// ---- Sources -----------------------------------------------------------------------

/** One claim of a note, named by the note's id and the claim's id. */
export interface ClaimRef {
  note: string;
  claim: string;
}

/**
 * Where a line of the lesson comes from (M22): claims of the notes, the note's own unmarked
 * sentences, a computation, or the Teacher's own knowledge.
 */
export type LessonSource =
  | { type: "note"; refs: ClaimRef[] }
  /** The note writer's own explanation (a sentence with no claim anchor); `note` is the note's id. */
  | { type: "note-text"; note: string }
  /**
   * Worked out by the writer. `checked` is present (and true) only when the writer ran the working as code and the run
   * finished without an error in the same call; code refuses the claim otherwise. Lessons and questions saved before it
   * existed have none, and are drawn as plain "worked out".
   */
  | { type: "computed"; how: string; checked?: true }
  | { type: "beyond" };

export function citationKey(ref: ClaimRef): string {
  return `${ref.note}#${ref.claim}`;
}

/** The passage a quote claim rests on, with the words around it in the saved source. */
export interface QuoteCitation {
  sourceId: string;
  /** The saved source's title, for the lesson's numbered Sources list; lessons saved before it was kept have none. */
  sourceTitle?: string;
  /** The claim's quoted words. */
  text: string;
  /** The saved text just before and after the quote; empty when the saved source could not be read at that place. */
  before: string;
  after: string;
  page?: number;
}

/** Everything the window needs to show a cited claim and its passage, kept with the lesson (M22.10). */
export interface Citation {
  ref: ClaimRef;
  noteTitle: string;
  /** The claim's visible mark, such as "(web: Khan Academy)", the same as the Library shows (M33). */
  mark: string;
  basis: "quote" | "computed" | "reasoned";
  /** The claim's sentence as the note states it. */
  claimText: string;
  quote?: QuoteCitation;
  /** For a computed claim: how it was worked out. */
  detail?: string;
  /** For a reasoned claim: the claims it follows from. */
  from?: string[];
}

// ---- Blocks ------------------------------------------------------------------------

/** One line of a worked example, or the answer of a reveal. */
export interface Line {
  text: string;
  source: LessonSource;
  /** A short plain-text title for a step of a worked example, shown as "Step 2: <title>". */
  title?: string;
}

/**
 * What kind of mistake a wrong pick option stands for (M24.1): the result of a named wrong
 * procedure, a known misconception, a look-alike from a neighbouring concept, the user's own
 * earlier wrong answer, the key with a condition dropped, or something else. Only Review
 * questions carry it; a lesson question saved before it has none.
 */
export const LURE_KINDS = ["wrong_procedure", "misconception", "look_alike", "own_earlier_wrong", "dropped_condition", "other"] as const;
export type LureKind = (typeof LURE_KINDS)[number];

/** How the app and the writer's brief name each lure kind in plain words. */
export const LURE_KIND_LABELS: Record<LureKind, string> = {
  wrong_procedure: "the result of a named wrong procedure",
  misconception: "a known misconception",
  look_alike: "a look-alike from a neighbouring concept",
  own_earlier_wrong: "the user's own earlier wrong answer",
  dropped_condition: "the key with a condition dropped",
  other: "another kind of wrong idea",
};

/** The lure kinds that must say which error they show: the named wrong procedure and the misconception. */
export const LURE_KINDS_WITH_ERROR: readonly LureKind[] = ["wrong_procedure", "misconception"];

export interface PickOption {
  id: string;
  text: string;
  right: boolean;
  /** Shown at once when this option is picked: why the key is right, or the wrong idea refuted. */
  feedback: string;
  /** For a wrong option of a Review question: the kind of mistake it stands for. */
  lure?: LureKind;
  /** For a wrong procedure or a misconception: the error it shows, in a sentence, so the feedback can name it. */
  error?: string;
}

export interface SelectItem {
  id: string;
  text: string;
  /** True when this item belongs in the right answer. */
  in: boolean;
  /** Why the item is in or out. */
  why: string;
}

export interface OrderPiece {
  id: string;
  text: string;
}

/** One side of a match: an item on the left, or one on the right. */
export interface MatchItem {
  id: string;
  text: string;
}

export type QuestionBody =
  /** Choose one. */
  | { format: "pick"; options: PickOption[] }
  /** Choose all that apply: the right answer is exactly the items that are `in`. */
  | { format: "select_all"; items: SelectItem[] }
  /**
   * Put in order. `pieces` are in the order shown; `key` is the right order, as piece ids. `otherOrders`
   * lists any other order that is just as right (steps that may swap); questions saved before it have none.
   */
  | { format: "order"; pieces: OrderPiece[]; key: string[]; otherOrders?: string[][]; feedback: { right: string; wrong: string } }
  /**
   * Pair each item on the left with exactly one on the right (a line drawn between two columns). There are
   * as many right items as left ones and no extras; `left` and `right` are each in the order shown, both
   * shuffled; `key` gives each left item's right partner. Graded as a whole, one-to-one.
   */
  | { format: "match"; left: MatchItem[]; right: MatchItem[]; key: Record<string, string>; feedback: { right: string; wrong: string } };

/**
 * The writer's own label for what a Review question tests (M24), from a menu by depth: Recognize asks
 * the user to say what a thing is or to tell it from a look-alike; Understand to explain, compare,
 * classify or predict; Apply to compute, set a problem up, find a first wrong step, or use the idea in
 * a new case (for a subject with no numbers, such as a language). A lesson question saved before the
 * label existed has none.
 */
export const QUESTION_KINDS_BY_DEPTH = {
  Recognize: ["say what it is", "tell it from a look-alike"],
  Understand: ["explain why", "compare", "classify", "predict"],
  Apply: ["compute on new numbers", "set up a problem", "find the first wrong step", "use it in a new case"],
} as const;

export const QUESTION_KINDS = [...QUESTION_KINDS_BY_DEPTH.Recognize, ...QUESTION_KINDS_BY_DEPTH.Understand, ...QUESTION_KINDS_BY_DEPTH.Apply] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** A practice question inside a lesson (M22.3): graded by code, with its feedback written ahead. */
export interface Question {
  /** Unique within the lesson: q1, q2, ... */
  id: string;
  /** Markdown with maths. */
  stem: string;
  /** For a Review question: what it tests (`QUESTION_KINDS`). Required of a newly written one, optional when read. */
  kind?: QuestionKind;
  /** Where the answer key comes from; never "beyond" (the note's own words are allowed). */
  source: LessonSource;
  /** The answer and why, in a few sentences: what "I don't know" shows. */
  explanation: string;
  body: QuestionBody;
}

/**
 * What a text block is, when it is more than plain explanation: the one idea of a part the
 * learner must keep ("key"), a term and what it means ("definition"), a practical piece of
 * advice for using the idea ("tip"), a common mistake with why it is wrong and the right
 * version ("mistake"), or the lesson's closing summary ("recap"). The window gives each role
 * one look and one colour. This is the whole set; lessons saved before "tip" have none.
 */
export const TEXT_ROLES = ["key", "definition", "tip", "mistake", "recap"] as const;
export type TextRole = (typeof TEXT_ROLES)[number];

/** The small label the window shows on a role's block. */
export const TEXT_ROLE_LABELS: Record<TextRole, string> = {
  key: "Key idea",
  definition: "Definition",
  tip: "Tip",
  mistake: "Common mistake",
  recap: "Recap",
};

export type LessonBlock =
  /**
   * Text with no `role` is plain explanation; lessons saved before roles existed have none. A
   * role's box may carry a short plain-text `title`, shown after its label.
   */
  | { kind: "text"; text: string; source: LessonSource; role?: TextRole; title?: string }
  /**
   * A short heading in plain text. Level 1 (the default; lessons saved before levels have none)
   * opens a part of the lesson and is a landmark in the outline. Level 2 is a sub-heading
   * inside a part and is not a landmark. It carries no source.
   */
  | { kind: "heading"; text: string; level?: 1 | 2 }
  | { kind: "example"; title: string; steps: Line[] }
  /** Predict (or compare, or write), then reveal the answer; not graded. */
  | { kind: "reveal"; prompt: string; answer: Line }
  | { kind: "question"; question: Question }
  /** A source passage, shown in full: the quote of one claim. */
  | { kind: "excerpt"; ref: ClaimRef };

export interface Lesson {
  conceptId: string;
  conceptTitle: string;
  subject: string;
  /** The one clear win: what the user can do after the lesson. */
  win: string;
  /** One line tying the concept to the user's goal, when the tie is real. */
  goalLine: string | null;
  /** How it was taught (the picture, the main example), for later lessons to build on (M22.9). */
  taught: string;
  blocks: LessonBlock[];
  /** Every claim the lesson cites, by `citationKey`. */
  citations: Record<string, Citation>;
  /** The titles of the notes the lesson cites as "note-text", by note id; lessons saved before they were kept have none. */
  noteTitles?: Record<string, string>;
}

// ---- Answers and grading -----------------------------------------------------------

/** What the user gave for one question. "idk" is the "I don't know" button: a miss with the answer shown. */
export type Response =
  | { kind: "pick"; choice: string }
  | { kind: "select_all"; chosen: string[] }
  | { kind: "order"; order: string[] }
  /** For each left item's id, the id of the right item picked for it. */
  | { kind: "match"; pairs: Record<string, string> }
  | { kind: "idk" };

/** The user's responses by question id. */
export type Answers = Record<string, Response>;

export interface Graded {
  correct: boolean;
  /** The user pressed "I don't know". */
  idk: boolean;
}

/** Code grades every inline question (M22.3). A response of the wrong kind for the question is a miss. */
export function gradeResponse(question: Question, response: Response): Graded {
  if (response.kind === "idk") return { correct: false, idk: true };
  const body = question.body;
  let correct = false;
  if (body.format === "pick" && response.kind === "pick") {
    correct = body.options.some((o) => o.id === response.choice && o.right);
  } else if (body.format === "select_all" && response.kind === "select_all") {
    const chosen = new Set(response.chosen);
    correct = body.items.every((item) => chosen.has(item.id) === item.in) && [...chosen].every((id) => body.items.some((i) => i.id === id));
  } else if (body.format === "order" && response.kind === "order") {
    const same = (order: readonly string[]): boolean => response.order.length === order.length && response.order.every((id, i) => id === order[i]);
    correct = same(body.key) || (body.otherOrders ?? []).some(same);
  } else if (body.format === "match" && response.kind === "match") {
    // One-to-one: every left item has its key partner, and no right item is used twice.
    const picked = body.left.map((l) => response.pairs[l.id]);
    correct = body.left.every((l, i) => picked[i] === body.key[l.id]) && new Set(picked).size === body.left.length && Object.keys(response.pairs).length === body.left.length;
  }
  return { correct, idk: false };
}

/** The response that is right for a question: for tests and scripts that answer a lesson as the key does. */
export function rightResponse(question: Question): Response {
  const body = question.body;
  switch (body.format) {
    case "pick":
      return { kind: "pick", choice: body.options.find((o) => o.right)?.id ?? "" };
    case "select_all":
      return { kind: "select_all", chosen: body.items.filter((i) => i.in).map((i) => i.id) };
    case "order":
      return { kind: "order", order: body.key };
    case "match":
      return { kind: "match", pairs: { ...body.key } };
  }
}

/** The question blocks of a lesson, in order. */
export function questionsOf(lesson: Pick<Lesson, "blocks">): Question[] {
  return lesson.blocks.flatMap((b) => (b.kind === "question" ? [b.question] : []));
}

/**
 * How many blocks the page shows (M22.2): everything up to and including the first
 * question not yet answered, or the whole lesson when every question is answered. The
 * page stops there; the rest appears once the user answers or presses "I don't know".
 */
export function visibleBlockCount(blocks: readonly LessonBlock[], answers: Answers): number {
  const stop = blocks.findIndex((b) => b.kind === "question" && answers[b.question.id] === undefined);
  return stop === -1 ? blocks.length : stop + 1;
}

/** Every inline question has an answer (or "I don't know"), so the lesson may be finished. */
export function allAnswered(lesson: Pick<Lesson, "blocks">, answers: Answers): boolean {
  return questionsOf(lesson).every((q) => answers[q.id] !== undefined);
}

/** A response that fits the question's format and names only options, items or pieces that exist. */
export function isResponseFor(question: Question, response: unknown): response is Response {
  if (typeof response !== "object" || response === null) return false;
  const r = response as Record<string, unknown>;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  const body = question.body;
  switch (r["kind"]) {
    case "idk":
      return true;
    case "pick":
      return body.format === "pick" && typeof r["choice"] === "string" && body.options.some((o) => o.id === r["choice"]);
    case "select_all": {
      const chosen = r["chosen"];
      return body.format === "select_all" && strings(chosen) && chosen.every((id) => body.items.some((i) => i.id === id));
    }
    case "order": {
      const order = r["order"];
      return body.format === "order" && strings(order) && order.length === body.pieces.length && body.pieces.every((p) => order.includes(p.id));
    }
    case "match": {
      const pairs = r["pairs"];
      if (body.format !== "match" || typeof pairs !== "object" || pairs === null || Array.isArray(pairs)) return false;
      const given = pairs as Record<string, unknown>;
      // Every left item names a right item that exists. Two items naming the same one is a wrong answer, which grading marks as a miss.
      return Object.keys(given).length === body.left.length && body.left.every((l) => typeof given[l.id] === "string" && body.right.some((x) => x.id === given[l.id]));
    }
    default:
      return false;
  }
}
