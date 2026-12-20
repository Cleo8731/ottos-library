// Review's question writer (RD-24 to RD-26): what the writer hands back (`reviewQuestionSchema`),
// the checks code runs on it before it is kept, the step that turns it into a question as shown
// (shuffled, with the cited claims' passages), and the call itself.
//
// The writer is a plain function of a plain input (`ReviewWriterInput`), so a test script can hand
// it made-up histories and assessments. Gathering the input from the database and the notes is
// `writer-input.ts`; storing the result is `question-store.ts`.
//
// The checks plug into the call layer's output check the same way a lesson's do: the call layer
// sends a refused answer back once (`MAX_TRIES`), with each problem as one line.
import * as z from "zod/v4";
import { citationKey, LURE_KINDS, LURE_KINDS_WITH_ERROR, QUESTION_KINDS, type Citation, type ClaimRef, type LessonSource, type Question, type QuestionBody } from "../../shared/lesson.ts";
import type { ReviewWriterInput, WrittenReviewQuestion } from "../../shared/review.ts";
import type { SourceName } from "../../shared/claim-marks.ts";
import type { AuthorTag } from "../calls/author.ts";
import { runModelCall, type CallDeps, type CallOutcome } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { Outage } from "../calls/outage.ts";
import { citationFor, looksLike, refsOf, SAME_ORDER, seededRandom, shuffled, sourceChecker, toSource, type LessonContext, type NoteContext } from "../teach/lesson-shape.ts";
import { CHECKED_FIELD_HELP, openCodeTool, withCodeRules, type CodeRuns } from "../containers/code-tool.ts";
import { REVIEW_QUESTION_MAX_WORDS, REVIEW_QUESTION_TARGET_WORDS, REVIEW_WRITER_BRIEF, reviewWriterPrompt } from "./writer-brief.ts";
import { wordCount } from "./timing.ts";
import { withoutFigures } from "../../shared/figures.ts";
import { NO_FIGURES, askProblems, figureAsksSchema, marksIn, textsIn, type FigureChoices } from "../figures/asks.ts";
import type { TextFigures } from "../figures/figures.ts";
import type { KeptText, NewKeptFigure } from "../figures/kept.ts";

// ---- What the writer hands back -----------------------------------------------------

// No field has a longest length and no list has a largest size: how long a question is and how many
// options it has are the writer's to decide (the user, 2026-11-27: no limit on what the user gets).
const text = z.string().trim().min(1);

const claimRef = z.strictObject({
  note: z.string().describe("The note's id, such as ab-05."),
  claim: z.string().describe("The claim's id from the note's anchor, such as c3."),
});

/** The key's source; in a call that has the code tool a worked-out one may also say its working was checked by running code. */
function sourceSchema(withChecked: boolean) {
  const plain = z.strictObject({ type: z.literal("computed"), how: text.describe("How you worked the key out from the note, step by step, so it can be checked. The user sees it as worked out.") });
  const checked = plain.extend({ checked: z.boolean().optional().describe(CHECKED_FIELD_HELP) });
  // Without the tool the field is left out of what the writer sees; with it left out, a "checked" in the answer is refused as an unknown field.
  const computed = (withChecked ? checked : plain) as typeof checked;
  return z
    .discriminatedUnion("type", [
      z.strictObject({ type: z.literal("note"), refs: z.array(claimRef).min(1).describe("The claims of the notes the key rests on.") }),
      z.strictObject({ type: z.literal("note-text"), note: z.string().describe("The id of the note whose own unmarked sentences (no anchor) the key rests on.") }),
      computed,
    ])
    .describe('What the reason the key is right rests on: claims of the notes (type "note"), the own unmarked sentences of a note ("note-text"), or your own working out from the note ("computed"). Never the earlier questions or the conversation\'s findings.');
}

const pickAnswer = z.strictObject({
  format: z.literal("pick"),
  options: z
    .array(
      z.strictObject({
        text,
        right: z.boolean().describe("True for the one key, false for each wrong option."),
        feedback: text.describe("Shown at once when this option is picked. For the key, why it is right; for a wrong option, the wrong idea named and refuted and the right one given."),
        lure: z.enum(LURE_KINDS).optional().describe("Wrong options only: the kind of mistake the option stands for. Leave it out on the key."),
        error: text.optional().describe("Wrong options of kind wrong_procedure or misconception: the error the option shows, in one sentence."),
      }),
    )
    .min(2),
});

const selectAllAnswer = z.strictObject({
  format: z.literal("select_all"),
  items: z
    .array(
      z.strictObject({
        text,
        in: z.boolean().describe("True when the item belongs in the right answer."),
        why: text.describe("Why the item is in or out."),
      }),
    )
    .min(2),
});

const orderAnswer = z.strictObject({
  format: z.literal("order"),
  steps: z.array(text).min(2).describe("The pieces in the RIGHT order. The app shuffles them for the user."),
  otherOrders: z
    .array(z.array(z.number().int()))
    .optional()
    .describe("Only when two steps could swap: each other order that is just as right, as the numbers of the steps above (the first step is 1). Leave it out when there is only one right order."),
  feedback: z.strictObject({
    right: text.describe("Shown when the order is right."),
    wrong: text.describe("Shown when the order is wrong: what the right order is and why."),
  }),
});

const matchAnswer = z.strictObject({
  format: z.literal("match"),
  pairs: z
    .array(z.strictObject({ left: text.describe("An item shown on the left."), right: text.describe("The one item on the right that goes with it.") }))
    .min(2)
    .describe("Each left item with its one partner. No extra right items. The app shuffles the right items."),
  feedback: z.strictObject({
    right: text.describe("Shown when every pair is right."),
    wrong: text.describe("Shown when a pair is wrong: the right pairing and why."),
  }),
});

function questionSchema(withChecked: boolean) {
  return z.strictObject({
    kind: z.enum(QUESTION_KINDS).describe("What the question tests, from the menu for the concept's depth."),
    stem: text.describe("The question, one reading, Markdown with maths."),
    source: sourceSchema(withChecked),
    explanation: text.describe('The answer and why, readable without the options. The app shows it after "I don\'t know".'),
    answer: z.discriminatedUnion("format", [pickAnswer, selectAllAnswer, orderAnswer, matchAnswer]),
    figures: figureAsksSchema,
  });
}

/** The writer's format without the code tool, and with it (a worked-out key may say "checked"). */
export const reviewQuestionSchema = questionSchema(false);
export const reviewQuestionSchemaWithCode = questionSchema(true);

export type WrittenQuestion = z.infer<typeof reviewQuestionSchemaWithCode>;
type Answer = WrittenQuestion["answer"];

// ---- The checks ---------------------------------------------------------------------

/** Text that stands for the "I don't know" button, which the app adds itself: no option may read like it. */
const READS_AS_IDK = /^(idontknow|dontknow|idk|iamnotsure|imnotsure|notsure|noidea|unsure)$/;

/**
 * The problems code finds in a written question, one plain sentence each; none when it may be kept.
 * Every problem is listed so the one rewrite can fix them all. The schema has already said what
 * a schema can: the fields, the kind label, and that each feedback is there.
 */
export function checkReviewQuestion(out: WrittenQuestion, ctx: Pick<LessonContext, "notes">, codeRuns?: CodeRuns, figures: FigureChoices = NO_FIGURES): string[] {
  const problems: string[] = [];
  // A figure's line stands in the stem only.
  problems.push(...askProblems(out.figures, [out.stem], [{ where: "the explanation, an option or a feedback", text: [out.explanation, ...textsIn(out.answer)].join("\n") }], figures));
  problems.push(...sourceChecker(ctx, codeRuns).checkSource(out.source, "source", false));

  const a: Answer = out.answer;
  const texts = (items: readonly string[], what: string): void => {
    const seen = new Set<string>();
    for (const t of items) {
      const key = looksLike(t);
      if (seen.has(key)) problems.push(`answer: two ${what} look the same ("${t}")`);
      seen.add(key);
      if (READS_AS_IDK.test(t.toLowerCase().replace(/[^a-z]/g, ""))) problems.push(`answer: ${what} must not read as "I don't know" ("${t}"); the app adds that button itself`);
    }
  };

  if (a.format === "pick") {
    const rights = a.options.filter((o) => o.right).length;
    if (rights !== 1) problems.push(`answer: a pick needs exactly one right option, found ${rights}`);
    a.options.forEach((o, i) => {
      const at = `answer.options.${i}`;
      if (o.right) {
        if (o.lure !== undefined) problems.push(`${at}: the key has no lure kind; leave "lure" out`);
        if (o.error !== undefined) problems.push(`${at}: the key shows no error; leave "error" out`);
      } else if (o.lure === undefined) {
        problems.push(`${at}: a wrong option needs its lure kind (one of ${LURE_KINDS.join(", ")})`);
      } else if (LURE_KINDS_WITH_ERROR.includes(o.lure) && o.error === undefined) {
        problems.push(`${at}: a ${o.lure} option needs "error", the error it shows in one sentence`);
      }
    });
    texts(a.options.map((o) => o.text), "options");
  } else if (a.format === "select_all") {
    if (!a.items.some((i) => i.in)) problems.push("answer: a select_all needs at least one item that is in");
    texts(a.items.map((i) => i.text), "items");
  } else if (a.format === "order") {
    texts(a.steps, "steps");
    const seen = new Set<string>([a.steps.map((_, i) => i + 1).join(",")]);
    (a.otherOrders ?? []).forEach((order, i) => {
      const at = `answer.otherOrders.${i}`;
      const sorted = [...order].sort((x, y) => x - y);
      if (order.length !== a.steps.length || sorted.some((n, j) => n !== j + 1)) {
        problems.push(`${at}: each other order lists every step number from 1 to ${a.steps.length} exactly once`);
      } else if (seen.has(order.join(","))) {
        problems.push(`${at}: this order is the right order again, or another other order listed twice`);
      }
      seen.add(order.join(","));
    });
  } else {
    texts(a.pairs.map((p) => p.left), "left items");
    texts(a.pairs.map((p) => p.right), "right items");
  }

  // The user's cap on what a question shows: the stem and everything to choose from.
  const shown = a.format === "pick" ? a.options.map((o) => o.text) : a.format === "select_all" ? a.items.map((i) => i.text) : a.format === "order" ? a.steps : a.pairs.flatMap((p) => [p.left, p.right]);
  // A figure's line is not words the learner reads.
  const words = [withoutFigures(out.stem), ...shown].reduce((n, t) => n + wordCount(t), 0);
  if (words > REVIEW_QUESTION_MAX_WORDS) {
    problems.push(`length: the stem and what the user chooses from are ${words} words together; the most is ${REVIEW_QUESTION_MAX_WORDS} and the aim is about ${REVIEW_QUESTION_TARGET_WORDS}. Shorten the setting, and take the reasons out of the options unless the reason is what is tested`);
  }
  return problems;
}

/** The shape the call layer hands the writer: the schema, and the checks above for this concept's notes. With `codeRuns` (a call that has the code tool) the key's working may say "checked", held against those runs. */
export function reviewQuestionShape(ctx: Pick<LessonContext, "notes">, onRefused?: (problems: string[]) => void, codeRuns?: CodeRuns, figures: FigureChoices = NO_FIGURES) {
  return defineShape({
    name: "write_review_question",
    description: "Give the finished Review question on this concept. Call it once, when the question is complete.",
    schema: codeRuns === undefined ? (reviewQuestionSchema as typeof reviewQuestionSchemaWithCode) : reviewQuestionSchemaWithCode,
    extraChecks: (value) => checkReviewQuestion(value, ctx, codeRuns, figures),
    ...(onRefused === undefined ? {} : { onRefused }),
  });
}

// ---- From what the writer wrote to the question as shown ---------------------------------

/** Whether every option is a plain number, so the options keep their numeric order instead of being shuffled (M24.3). */
function allNumbers(texts: readonly string[]): boolean {
  return texts.length > 0 && texts.every((t) => /^[-+]?\d[\d,]*(\.\d+)?$/.test(t.trim()) && Number.isFinite(Number(t.trim().replace(/,/g, ""))));
}

const numeric = (t: string): number => Number(t.trim().replace(/,/g, ""));

function buildBody(a: Answer, random: () => number): QuestionBody {
  if (a.format === "pick") {
    const options = a.options.map((o, i) => ({
      id: `o${i + 1}`,
      text: o.text,
      right: o.right,
      feedback: o.feedback,
      ...(o.lure === undefined ? {} : { lure: o.lure }),
      ...(o.error === undefined ? {} : { error: o.error }),
    }));
    return { format: "pick", options: allNumbers(options.map((o) => o.text)) ? [...options].sort((x, y) => numeric(x.text) - numeric(y.text)) : shuffled(options, random) };
  }
  if (a.format === "select_all") {
    const items = a.items.map((it, i) => ({ id: `i${i + 1}`, text: it.text, in: it.in, why: it.why }));
    return { format: "select_all", items: allNumbers(items.map((i) => i.text)) ? [...items].sort((x, y) => numeric(x.text) - numeric(y.text)) : shuffled(items, random) };
  }
  if (a.format === "order") {
    const key = a.steps.map((_, i) => `p${i + 1}`);
    const pieces = a.steps.map((t, i) => ({ id: key[i] as string, text: t }));
    const valid = [key, ...(a.otherOrders ?? []).map((order) => order.map((n) => `p${n}`))];
    // The shuffle must not hand the user an order that is right.
    const isRight = (shown: readonly { id: string }[]): boolean => valid.some((v) => SAME_ORDER(shown.map((p) => p.id), v));
    let shown = shuffled(pieces, random);
    for (let tries = 0; tries < 10 && isRight(shown); tries++) shown = shuffled(pieces, random);
    // Rotating every step by one never matches a right order unless the steps could all swap; a step list that wrong is shown as it is.
    if (isRight(shown)) shown = [...pieces.slice(1), pieces[0] as (typeof pieces)[number]];
    return { format: "order", pieces: shown, key, ...(a.otherOrders === undefined || a.otherOrders.length === 0 ? {} : { otherOrders: valid.slice(1) }), feedback: a.feedback };
  }
  const left = a.pairs.map((p, i) => ({ id: `l${i + 1}`, text: p.left }));
  const right = a.pairs.map((p, i) => ({ id: `r${i + 1}`, text: p.right }));
  const key = Object.fromEntries(left.map((l, i) => [l.id, `r${i + 1}`]));
  // Both columns are shuffled: the writer's own order of the pairs may follow a pattern.
  const shownLeft = shuffled(left, random);
  // The right items in the order of their partners on the left, which would give the pairs away: no item may be shown level with its partner in every row.
  const level = shownLeft.map((l) => right.find((r) => r.id === key[l.id]) as (typeof right)[number]);
  const givesAway = (shown: readonly { id: string }[]): boolean => SAME_ORDER(shown.map((r) => r.id), level.map((r) => r.id));
  let shownRight = shuffled(right, random);
  for (let tries = 0; tries < 10 && givesAway(shownRight); tries++) shownRight = shuffled(right, random);
  if (givesAway(shownRight)) shownRight = [...level.slice(1), level[0] as (typeof right)[number]];
  return { format: "match", left: shownLeft, right: shownRight, key, feedback: a.feedback };
}

/**
 * The question as it will be shown and stored. The writer's output must have passed
 * `checkReviewQuestion`. The question's id is given by the caller; options are shuffled from the
 * concept's id and that id, so the same question always comes out the same.
 */
export function buildReviewQuestion(out: WrittenQuestion, ctx: LessonContext, id: string): WrittenReviewQuestion {
  const random = seededRandom(`${ctx.concept.id}:${id}`);
  const written: LessonSource = toSource(out.source);
  const question: Question = { id, stem: out.stem, kind: out.kind, source: written, explanation: out.explanation, body: buildBody(out.answer, random) };

  const citations: Record<string, Citation> = {};
  for (const ref of refsOf(written) as ClaimRef[]) {
    const key = citationKey(ref);
    if (citations[key] === undefined) citations[key] = citationFor(ref, ctx);
  }
  return {
    question,
    citations,
    ...(written.type === "note-text" ? { noteTitles: { [written.note]: ctx.notes.get(written.note)?.title ?? written.note } } : {}),
  };
}

// ---- The call --------------------------------------------------------------------------

/** What the writer needs beyond the plain input to look up the passages the key cites. */
export interface SourceAccess {
  /** The saved text of a source, or null when it is not saved. */
  readSource: (sourceId: string) => string | null;
  sourceNames?: Readonly<Record<string, SourceName>>;
  sourceTitles?: Readonly<Record<string, string>>;
  sourceUrls?: Readonly<Record<string, string>>;
}

export type WriteQuestionResult =
  | {
      ok: true;
      written: WrittenReviewQuestion;
      callId: number;
      /** Who wrote it: the model, the effort and the time (R14). */
      author: AuthorTag;
      /** The problems of each answer the checks refused before this one was accepted; empty when it passed first time. */
      refusals: string[][];
      /** The question's figures, each with its drawing, and the question as the figure writer read it; absent when it has none. */
      figures?: { text: KeptText; figures: NewKeptFigure[] };
    }
  | {
      ok: false;
      message: string;
      outcome: Exclude<CallOutcome, "ok">;
      outage?: Outage;
      callId: number;
      /** The problems of each refused answer, so a log shows why the writer failed. */
      refusals: string[][];
    };

/** The notes a key may cite and the checks need: the concept's note, its prerequisites and its other linked notes shown in full. */
export function lessonContextOf(input: ReviewWriterInput, sources: SourceAccess): LessonContext {
  const notes = new Map<string, NoteContext>();
  for (const n of [input.concept, ...input.prerequisites, ...input.linkedFull]) notes.set(n.id, n);
  return { concept: input.concept, notes, ...sources };
}

/**
 * Writes one Review question for one concept with the "Review question writing" job's model, checks it,
 * and builds it as it will be shown. Nothing is stored; `question-store.ts` keeps it. The call layer sends
 * a refused answer back once; a second refusal ends the call as "refused_shape".
 */
export async function writeReviewQuestion(deps: CallDeps, input: ReviewWriterInput, sources: SourceAccess = { readSource: () => null }, figures?: TextFigures): Promise<WriteQuestionResult> {
  const ctx = lessonContextOf(input, sources);
  const refusals: string[][] = [];
  const noteId = input.concept.id;
  // A figure is drawn with a course's instructions only for a note one course holds; a shared or general note gets the general ones.
  const courses = (input.lenses ?? []).map((l) => l.subject);
  const figureSubject = courses.length === 1 ? courses[0]! : courses.length === 0 && !noteId.startsWith("lib-") ? noteId.slice(0, noteId.indexOf("-")) : "";
  /** One writing of the question, with the figures it may use. */
  const write = async (choices: FigureChoices): Promise<WriteQuestionResult & { value?: WrittenQuestion }> => {
    // Whether this call gets the code tool is looked at once, before it starts (RD-60), from every course that holds the note.
    const code = await openCodeTool(deps, [noteId], "review_writer");
    const result = await runModelCall(deps, {
      job: "review_writer",
      system: withCodeRules(REVIEW_WRITER_BRIEF, code),
      prompt: reviewWriterPrompt(input, choices),
      shape: reviewQuestionShape(ctx, (problems) => refusals.push(problems), code?.runs, choices),
      ...(code === null ? {} : { tools: code.tools }),
    });
    if (!result.ok) {
      return { ok: false, message: result.reason, outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }), callId: result.callId, refusals };
    }
    return { ok: true, written: buildReviewQuestion(result.value, ctx, `rq${result.callId}`), callId: result.callId, author: result.author, refusals, value: result.value };
  };
  if (figures === undefined) return write(NO_FIGURES);

  // A question cannot be answered without its figure, so the figure is drawn before the question is kept. Which figures
  // it may use is looked at once, before the call: a new one only while one can be drawn.
  const offers = figures.offers([...ctx.notes.keys()]);
  const first = await write({ canDraw: await figures.ready(), offers });
  if (!first.ok || first.value === undefined) return first;
  const withFigures = async (done: WriteQuestionResult & { value?: WrittenQuestion }): Promise<WriteQuestionResult | null> => {
    if (!done.ok || done.value === undefined) return done;
    const asked = figures.resolve(done.value.figures ?? [], marksIn([done.value.stem]));
    if (asked.length === 0) return done;
    const text: KeptText = { subject: figureSubject, title: input.concept.title, about: QUESTION_FIGURE_ABOUT, text: questionFigureText(done.value) };
    const drawn = await figures.drawNow(text, asked);
    return drawn === null ? null : { ...done, figures: { text, figures: drawn } };
  };
  // A figure that could not be drawn: the question is written once more, this time with no new figure.
  return (await withFigures(first)) ?? (await withFigures(await write({ canDraw: false, offers }))) ?? { ok: false, message: "The question's figure could not be drawn.", outcome: "error", callId: first.callId, refusals };
}

/** What the figure writer is told about a Review question's text. */
const QUESTION_FIGURE_ABOUT =
  'This text is a Review question, asked to find out whether the learner still remembers an idea. The learner sees the question and what they choose from, and answers from memory. The part after the line "Shown after the learner answers" is the answer: the figure agrees with it and never shows it or hints at it.';

/** A Review question as the figure writer reads it: the stem with its figure's line, what the learner chooses from, then the answer. */
function questionFigureText(out: WrittenQuestion): string {
  const a = out.answer;
  const shown = a.format === "pick" ? a.options.map((o) => o.text) : a.format === "select_all" ? a.items.map((i) => i.text) : a.format === "order" ? a.steps : a.pairs.flatMap((p) => [p.left, p.right]);
  // The steps of an order and the pairs of a match are shown shuffled, so their order here says nothing to hide.
  const heading = a.format === "pick" ? "The options (one is right):" : a.format === "select_all" ? "The items (the learner picks all that apply):" : a.format === "order" ? "The steps (shown shuffled; the learner puts them in order):" : "The items to pair (shown shuffled):";
  return [out.stem, heading, ...shown.map((t) => `- ${t}`), "Shown after the learner answers:", out.explanation].join("\n\n");
}
