// The probing conversation and its assessment (RD-37, RD-38).
//
// After Continue with rows ticked, the Teacher talks with the user about them, one turn at a time. A turn is a short
// explanation and then one thing to answer: a choice whose wrong options each match one wrong idea (the user may also
// answer it in their own words through its "Other…" row), a written question where options would give the answer away,
// or "Go on" when there is no question. Each turn is one model call built from the saved records (the ticked rows, the
// notes, what is known from before, the turns so far), so a pause or a restart loses nothing. The user's answers are
// evidence for the Teacher, never grades: they reach no memory record.
//
// The conversation ends with an assessment: for each cause, its concept, what the user knows, where it breaks, the
// misconceptions found, what to build from, and which ticked rows it covers. Code checks that every ticked row sits
// under exactly one cause and that each cause's concept is a ticked one, one of its prerequisites or a linked one.
// Assessments are kept for good; later conversations, re-teaches and the question writer read them.
//
// This file holds the shape, the checks, the prompt, the call and the records. What runs in the background, and the
// notices when a call fails, are in conversation.ts.
import * as z from "zod/v4";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import { cleanText } from "../../shared/locate-quote.ts";
import { citationKey, type Citation, type ClaimRef, type Response } from "../../shared/lesson.ts";
import type { ProbeMark, ProbeReply, ProbeTurnView, StoredUnit } from "../../shared/probe.ts";
import type { KnownIdeas, LinkedSummary, PastAssessment, PastQuestion } from "../../shared/review.ts";
import { noAnswerWords, runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { describeOutage, type Outage } from "../calls/outage.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { AuthorTag } from "../calls/author.ts";
import type { NoteStore } from "../notes/store.ts";
import { learnerLines, lessonLearner, type LessonLearner } from "../teach/learner-context.ts";
import { citationFor, looksLike, seededRandom, shuffled, sourceChecker, type NoteContext } from "../teach/lesson-shape.ts";
import { alsoUsesField, alsoUsesProblems, knownIdeas, knownIdeasSection, prerequisiteChain } from "../teach/course-ideas.ts";
import { noteSection } from "../teach/prompt.ts";
import { describePastQuestion } from "./past.ts";
import { reviewQuestionRow } from "./question-store.ts";
import { lessonAsText } from "./lesson-text.ts";
import { lessonContextFor, readyNotes } from "./note-context.ts";
import { noteSummary } from "./note-summary.ts";
import { pastSection } from "./writer-brief.ts";
import { linkedIds } from "./writer-input.ts";
import { sittingById } from "./sittings.ts";
import { checkLadder, ladderSchema, type LadderNext, type PracticeFacts, type PracticeSource } from "./practice-seam.ts";

export interface ProbeDeps {
  db: StudyDb;
  studyDir: string;
  notes: NoteStore;
  clock?: Clock;
  /** The model-call settings (a test passes a fake `query`, the app passes the plan usage); the database and clock are set here. */
  call?: Omit<CallDeps, "db" | "clock">;
  /** What the conversation is told of the learner; by default what they saved. */
  learner?: () => LessonLearner;
  /** Told, once the assessment is kept, which concepts it names (the causes and the ticked concepts they cover), so their waiting questions can be written again with it (RD-24). */
  onAssessed?: (noteIds: string[]) => void;
  /** Where a Practice conversation gets what it is about (PD-30). Absent for Review, whose conversations are about ticked rows. */
  practice?: PracticeSource;
}

// ---- What the Teacher writes -------------------------------------------------------------

const text = prose.trim().min(1);

const cause = z.object({
  note: z.string().describe("The id of the concept the cause is in, such as ab-05: a ticked concept, one of its prerequisites, or a concept linked to a ticked one."),
  knows: text.describe("What the user knows about it, as far as their answers show."),
  breaks: text.describe("Where their understanding breaks."),
  misconceptions: z.array(text).describe("The misconceptions found, each in a sentence; an empty list when none was found."),
  buildFrom: text.describe("What to build the re-teach from: what the user has that the teaching can start with."),
  covers: z.array(z.string()).min(1).describe("The ids of the ticked concepts this cause explains."),
});

const choiceNext = z.object({
  type: z.literal("choice"),
  question: text.describe("The question, in one reading."),
  options: z
    .array(
      z.object({
        text: text.describe("The option, as the user reads it."),
        right: z.boolean().describe("True for the one right option, false for each wrong one."),
        idea: z.string().describe("For a wrong option, the one specific wrong idea a user who picks it holds. For the right option, what picking it shows the user understands."),
      }),
    )
    .min(2),
});
const writtenNext = z.object({
  type: z.literal("written"),
  question: text.describe("A question the user answers in their own words, used only where listing options would give the answer away."),
});
const goOnNext = z.object({ type: z.literal("go_on") });
const next = z.discriminatedUnion("type", [
  choiceNext,
  writtenNext,
  goOnNext,
  z.object({ type: z.literal("assessment"), causes: z.array(cause).min(1).describe("One cause for each reason found. Every ticked concept is in the covers of exactly one cause.") }),
]);
/** A Practice conversation's assessment also picks the ladder's next step (PD-30), and the one item may sit under one cause or more (RD-38's rule, changed). */
const practiceNext = z.discriminatedUnion("type", [
  choiceNext,
  writtenNext,
  goOnNext,
  z.object({
    type: z.literal("assessment"),
    causes: z.array(cause).min(1).describe("One cause for each reason found. The item may sit under one cause or more; each cause's covers lists the concepts of the item it explains."),
    ladder: ladderSchema.describe("The ladder's next step, from what you found."),
  }),
]);

// The explanation comes first so that it can be shown while the rest is still being written.
const explanationField = prose
  .describe(
    "What you say to the user before the question: a short explanation in plain words (Markdown, with maths between dollar signs and code in fences). Where it states a fact from a note, put a mark such as [1] after the sentence and list it in citations. Leave it empty when the turn opens straight with its question, and when you give the assessment.",
  );
const citationsField = z
  .array(z.object({ number: z.number().int().min(1), note: z.string().describe("The note's id."), claim: z.string().describe("The claim's id from the note's anchor, such as c3.") }))
  .describe("What each mark such as [1] in the explanation stands for. An empty list when it has no marks.");
const NEXT_DESCRIPTION =
  "What the user does next: a choice question (the usual one; the user can still answer it in their own words), a written question only where options would give the answer away, \"go_on\" when there is no question, or the assessment when you know the cause.";

export const probeTurnSchema = z.object({ explanation: explanationField, citations: citationsField, next: next.describe(NEXT_DESCRIPTION), alsoUses: alsoUsesField("the turn") });
/** The turn of a Practice conversation: the same, with the ladder's step in its assessment. */
export const practiceProbeTurnSchema = z.object({ explanation: explanationField, citations: citationsField, next: practiceNext.describe(NEXT_DESCRIPTION), alsoUses: alsoUsesField("the turn") });

export type ProbeTurnOutput = z.infer<typeof probeTurnSchema>;
type PracticeTurnOutput = z.infer<typeof practiceProbeTurnSchema>;
type Cause = z.infer<typeof cause>;

/** What the Teacher is asked for: the next turn, or (after "Teach me now") the assessment now. */
export type ProbeMode = "turn" | "assess";

// ---- What the turn is built from -------------------------------------------------------------

/** A ticked row as the conversation reads it: the concept, the user's note and the questions it was missed on. */
export interface ProbeRow {
  noteId: string;
  title: string;
  note: string;
  /** The user's Review answers on the concept that are open, newest first. */
  answers: PastQuestion[];
}

/** What the user's earlier conversations and teachings on a concept found. */
export interface EarlierWork {
  /** How its lesson taught it (the lesson's "taught" line); null when no lesson is kept. */
  lessonTaught: string | null;
  /** Earlier assessments that name the concept, newest first. */
  assessments: { day: string; text: string }[];
  /** How earlier re-teaches taught it, newest first. */
  reteaches: { day: string; taught: string; text: string }[];
}

export interface ConversationContext {
  sessionId: number;
  rows: ProbeRow[];
  /** The notes the Teacher may cite, in full: the ticked concepts and their prerequisites. */
  notes: Map<string, NoteContext>;
  /** The notes linked to a ticked concept, as short summaries (not citable). */
  neighbours: LinkedSummary[];
  /** The concepts a cause may name: the ticked ones, their prerequisites (also theirs), and the concepts linked to a ticked one, each with a ready note. */
  causeIds: Set<string>;
  earlier: Map<string, EarlierWork>;
  /** The other ideas of the courses that hold the ticked concepts, learned and not learned yet; absent when none holds them. */
  ideas?: KnownIdeas;
  learner: LessonLearner;
  /** Set for a Practice conversation: what it is about instead of ticked rows (the rows are then the item's concepts, with no Review answers). */
  practice?: PracticeFacts;
}

/** The rows the user ticked, as the sitting kept them when they pressed Continue; null when the sitting has none. */
export function tickedRowsOf(db: StudyDb, sessionId: number): { noteId: string; title: string; note: string; answerIds: number[] }[] | null {
  const row = db.prepare("SELECT ticked_rows FROM review_sessions WHERE id = ?").get(sessionId) as { ticked_rows: string | null } | undefined;
  return row?.ticked_rows == null ? null : (JSON.parse(row.ticked_rows) as { noteId: string; title: string; note: string; answerIds: number[] }[]);
}

function answersOf(db: StudyDb, answerIds: readonly number[]): PastQuestion[] {
  const out: PastQuestion[] = [];
  for (const id of [...answerIds].sort((a, b) => b - a)) {
    const a = db.prepare("SELECT question_id, study_day, response FROM review_answers WHERE id = ?").get(id) as { question_id: number | null; study_day: string; response: string | null } | undefined;
    const q = a?.question_id == null ? undefined : reviewQuestionRow(db, a.question_id);
    if (a === undefined || q === undefined) continue;
    out.push(describePastQuestion(q.written.question, a.response === null ? ({ kind: "idk" } as Response) : (JSON.parse(a.response) as Response), a.study_day));
  }
  return out;
}

/** The earlier assessments that name the concept (as a cause or as a ticked concept a cause covered), newest first, leaving out one sitting's. */
export function assessmentsAbout(db: StudyDb, noteId: string, exceptSession?: number): StoredAssessment[] {
  const rows = db
    .prepare(
      `SELECT * FROM probe_assessments
       WHERE (note_id = ? OR EXISTS (SELECT 1 FROM json_each(covers) WHERE value = ?)) ${exceptSession === undefined ? "" : "AND session_id <> ?"}
       ORDER BY id DESC`,
    )
    .all(...(exceptSession === undefined ? [noteId, noteId] : [noteId, noteId, exceptSession])) as unknown as AssessmentRow[];
  return rows.map(assessmentFrom);
}

/** Every unit of an earlier re-teach (any sitting but this one) that teaches the concept or covers it, newest first. */
export function earlierReteachUnits(db: StudyDb, noteId: string, exceptSession?: number): { day: string; unit: StoredUnit }[] {
  const rows = db.prepare("SELECT session_id, study_day, units FROM reteaches ORDER BY id DESC").all() as { session_id: number; study_day: string; units: string }[];
  const out: { day: string; unit: StoredUnit }[] = [];
  for (const r of rows) {
    if (r.session_id === exceptSession) continue;
    for (const unit of JSON.parse(r.units) as StoredUnit[]) if (unit.noteId === noteId || unit.covers.includes(noteId)) out.push({ day: r.study_day, unit });
  }
  return out;
}

/** The concept's latest finished lesson's "taught" line. */
function lessonTaughtOf(db: StudyDb, noteId: string): string | null {
  const row = db.prepare("SELECT lesson FROM lessons WHERE note_id = ? AND state = 'finished' ORDER BY id DESC LIMIT 1").get(noteId) as { lesson: string } | undefined;
  return row === undefined ? null : ((JSON.parse(row.lesson) as { taught?: string }).taught ?? null);
}

/** One assessment as plain background for the next Teacher call. */
export function assessmentText(a: Pick<StoredAssessment, "title" | "knows" | "breaks" | "misconceptions" | "buildFrom">): string {
  const lines = [`Cause in "${a.title}". What the user knew: ${a.knows} Where it broke: ${a.breaks}`];
  if (a.misconceptions.length > 0) lines.push(`Misconceptions found: ${a.misconceptions.join(" ")}`);
  lines.push(`What to build from: ${a.buildFrom}`);
  return lines.join(" ");
}

/**
 * What the Teacher is given for a conversation (RD-37): the ticked rows with their questions, answers and notes, the
 * ticked concepts' notes and their prerequisites' notes, what is known from before, and what the user wrote about themselves. `more`
 * names concepts whose notes are also given in full (the re-teach's causes). Null when the sitting has no ticked rows.
 */
export function loadConversation(deps: ProbeDeps, sessionId: number, more: Iterable<string> = []): ConversationContext | null {
  const { db, notes } = deps;
  // A Practice conversation is about one item: its concepts stand where ticked rows stand, with no Review answers (PD-30).
  const mode = (db.prepare("SELECT mode FROM review_sessions WHERE id = ?").get(sessionId) as { mode: "review" | "practice" } | undefined)?.mode;
  const practice = mode === "practice" ? (deps.practice?.facts(sessionId) ?? null) : undefined;
  if (practice === null || (mode === "practice" && practice === undefined)) return null;
  const ticked = practice === undefined ? tickedRowsOf(db, sessionId) : practice.concepts.map((c) => ({ noteId: c.noteId, title: c.title, note: "", answerIds: [] as number[] }));
  if (ticked === null) return null;
  const rows: ProbeRow[] = ticked.map((t) => ({
    noteId: t.noteId,
    title: t.title,
    note: t.note,
    answers: answersOf(db, t.answerIds),
  }));
  const full = new Set<string>();
  const addWithPrerequisites = (id: string): void => {
    full.add(id);
    for (const p of notes.read(id)?.prerequisites ?? []) full.add(p);
  };
  for (const r of rows) addWithPrerequisites(r.noteId);
  for (const id of more) addWithPrerequisites(id);
  const given = readyNotes(deps, full);

  const written = notes.ids();
  const causeIds = new Set<string>();
  const neighbourIds: string[] = [];
  for (const r of rows) {
    causeIds.add(r.noteId);
    for (const id of prerequisiteChain(notes, r.noteId)) causeIds.add(id);
    const note = notes.read(r.noteId);
    if (note === null) continue;
    for (const id of linkedIds(note)) {
      causeIds.add(id);
      if (!full.has(id) && !neighbourIds.includes(id)) neighbourIds.push(id);
    }
  }
  const neighbourNotes = readyNotes(deps, neighbourIds.filter((id) => written.has(id)));
  const neighbours = [...neighbourNotes.values()].map((n): LinkedSummary => noteSummary({ ...n, terms: [...n.terms], prerequisites: [...n.prerequisites], sources: [...n.sources] }));
  // A cause is taught from its note, so a prerequisite or a linked concept without a ready note is not one. A ticked concept always
  // is, so the conversation can end even when one's note has lost its claims.
  const ready = readyNotes(deps, causeIds);
  for (const id of [...causeIds]) if (!ready.has(id) && !rows.some((r) => r.noteId === id)) causeIds.delete(id);

  const earlier = new Map<string, EarlierWork>();
  for (const id of new Set([...rows.map((r) => r.noteId), ...more])) {
    earlier.set(id, {
      lessonTaught: lessonTaughtOf(db, id),
      assessments: assessmentsAbout(db, id, sessionId).map((a) => ({ day: a.studyDay, text: assessmentText(a) })),
      reteaches: earlierReteachUnits(db, id, sessionId).map((u) => ({ day: u.day, taught: u.unit.lesson.taught, text: lessonAsText(u.unit.lesson) })),
    });
  }
  const ideas = knownIdeas(db, notes, rows.map((r) => r.noteId));
  return { sessionId, rows, notes: given, neighbours, causeIds, earlier, ...(ideas === undefined ? {} : { ideas }), learner: (deps.learner ?? ((): LessonLearner => lessonLearner(db)))(), ...(practice === undefined ? {} : { practice }) };
}

// ---- The checks ------------------------------------------------------------------------------

/** The problems code finds in the Teacher's turn, one plain sentence each. */
export function checkTurn(out: ProbeTurnOutput | PracticeTurnOutput, ctx: Pick<ConversationContext, "rows" | "notes" | "causeIds" | "practice" | "ideas">, mode: ProbeMode): string[] {
  const problems: string[] = [];
  const { refProblem } = sourceChecker({ notes: ctx.notes });
  const numbers = new Set<number>();
  out.citations.forEach((c, i) => {
    if (numbers.has(c.number)) problems.push(`citations.${i}: number ${c.number} is used twice`);
    numbers.add(c.number);
    const why = refProblem({ note: c.note, claim: c.claim });
    if (why !== null) problems.push(`citations.${i}: ${why}`);
  });

  const n = out.next;
  // The assessment is for the app: the user reads none of it.
  if (n.type !== "assessment") problems.push(...alsoUsesProblems(out.alsoUses, ctx.ideas, "the turn"));
  if (mode === "assess" && n.type !== "assessment") problems.push('next: the user pressed "Teach me now", so give the assessment now (type "assessment")');
  if (n.type === "go_on" && out.explanation.trim() === "") problems.push('next: a turn with no question must have an explanation ("go_on" follows what you said)');
  if (n.type === "choice") {
    const rightCount = n.options.filter((o) => o.right).length;
    if (rightCount !== 1) problems.push(`next.options: a choice needs exactly one right option, found ${rightCount}`);
    n.options.forEach((o, i) => {
      if (!o.right && o.idea.trim() === "") problems.push(`next.options.${i}: a wrong option must name the one wrong idea it matches`);
      if (/^(i don'?t know|none of the above|all of the above)\b/i.test(o.text.trim()) || /^other\W*$/i.test(o.text.trim())) problems.push(`next.options.${i}: do not write "${o.text.trim()}"; the app adds "Other…" and "I don't know"`);
    });
    const seen = new Set<string>();
    for (const o of n.options) {
      const key = looksLike(o.text);
      if (seen.has(key)) problems.push(`next.options: two options look the same ("${o.text}")`);
      seen.add(key);
    }
  }
  if (n.type === "assessment") {
    problems.push(...checkCauses(n.causes, ctx));
    if (ctx.practice !== undefined) problems.push(...checkLadder("ladder" in n ? (n.ladder as LadderNext) : emptyLadder, ctx.practice.ladder));
  }
  return problems;
}

/** What a Practice assessment that left out its ladder step is checked as: it has no decision, so every rule refuses it. */
const emptyLadder = { decision: "stay", rung: null, skills: [], reason: "x" } as const satisfies LadderNext;

/** Every ticked row under exactly one cause, and each cause's concept one a cause may name (RD-38). */
export function checkCauses(causes: readonly Cause[], ctx: Pick<ConversationContext, "rows" | "causeIds" | "practice">): string[] {
  const problems: string[] = [];
  const ticked = ctx.rows.map((r) => r.noteId);
  const covered = new Map<string, number>();
  const concepts = new Set<string>();
  causes.forEach((c, i) => {
    if (!ctx.causeIds.has(c.note)) problems.push(`next.causes.${i}.note: ${c.note} is not a ticked concept, a prerequisite of one, or a concept linked to one that has a note`);
    if (concepts.has(c.note)) problems.push(`next.causes.${i}.note: ${c.note} is the concept of two causes; put them in one cause (a shared concept is taught once)`);
    concepts.add(c.note);
    for (const id of c.covers) {
      if (!ticked.includes(id)) problems.push(`next.causes.${i}.covers: ${id} is not a ticked concept`);
      covered.set(id, (covered.get(id) ?? 0) + 1);
    }
  });
  // A Practice conversation has one item, which sits under one cause or more (PD-30): no concept of it needs a cause of its own.
  if (ctx.practice !== undefined) return problems;
  for (const id of ticked) {
    const times = covered.get(id) ?? 0;
    if (times === 0) problems.push(`next.causes: the ticked concept ${id} is in no cause's covers`);
    else if (times > 1) problems.push(`next.causes: the ticked concept ${id} is in the covers of ${times} causes; it must be in exactly one`);
  }
  return problems;
}

export function probeShape(ctx: ConversationContext, mode: ProbeMode, onProblems?: (problems: string[]) => void) {
  return defineShape({
    name: "probe_turn",
    description: "Give your next turn of the conversation: an explanation, and then one question, \"go on\", or the assessment when you know the cause. Call it once.",
    schema: (ctx.practice === undefined ? probeTurnSchema : practiceProbeTurnSchema) as typeof probeTurnSchema,
    extraChecks: (value) => {
      const problems = checkTurn(value, ctx, mode);
      if (problems.length > 0) onProblems?.(problems);
      return problems;
    },
  });
}

// ---- The brief and the request ---------------------------------------------------------------------

/** How a turn is given: shared by Review's conversation and Practice's. */
const PROBE_TURN_RULES = `## A turn
- A turn is a short explanation, then one thing for the user to do. The explanation is in plain words, short sentences and Markdown, with maths between dollar signs and code in fences. Keep it short: just enough to make your next question fair, or to answer what the user showed. The re-teach comes later; do not teach the whole idea here. A turn may open straight with its question when no explanation is needed (leave the explanation empty).
- Where the explanation states a fact from a note, put a mark such as [1] after the sentence and list it in citations (the note's id and the claim's id). Not every sentence needs one. Never cite for something the user said.
- What the user does next is one of:
  - "choice": a question with options. This is the usual kind: ask it unless options would give the answer away. Exactly one option is right. Each wrong option matches one specific wrong idea that a learner could really hold, and you name that idea in its idea field. The right option's idea says what picking it shows. Options are plausible, never absurd, never a trick, and the right one never stands out by form. Do not write "Other", "I don't know", "all of the above" or "none of the above": the app adds two rows after your options, "Other…", where the user types their own answer instead of picking one, and "I don't know". When the user used "Other…", the conversation shows you their own words and your options still listed with none picked: none of your options fit what they think, so read their words for the idea they hold.
  - "written": a question the user answers in their own words, with no options. Use it only where listing options would give the answer away (for example, asking them to name the step that comes next, or to say why something holds, when each option would state the reason). Where options are fair, ask a choice: the user can still answer in their own words through "Other…".
  - "go_on": no question; use it when the explanation is all the turn needs (the user presses Go on).
  - "assessment": the end of the conversation (see below).
- The user's answers are evidence, not grades. Never score them or say "correct" like a marker; respond to what they show. When the user pressed "I don't know", take that as information too.
- The user can read all of a turn with what they have. Each term and notation in it is one they were taught, or is explained where it stands. An idea the request lists as not learned yet is not theirs to use, even where a note uses it. A question gives only the facts its answer depends on.
- Being able to check an answer does not show that the user can find it. If finding it mattered and that is still unclear, ask how they would start, with the answer hidden.

`;

export const PROBE_BRIEF = `You are the Teacher in a personal study app. The user has just finished a Review quiz and ticked some of the questions as unclear. You now talk with them, one turn at a time, to find out why they went wrong. A short re-teach is written from what you find, so your job is to find the cause, not to teach everything. Give each turn to the app by calling the probe_turn tool once.

## What you work from
- The ticked rows: each is a concept, the Review questions the user got wrong or marked unclear on it (with the key and, for a pick, the lure kind of each wrong option), what the user gave, and the line they wrote about it.
- The notes of the ticked concepts and of their prerequisites, in full. Each is shown with its unusable claims already removed. A sentence that a saved source backs ends with an anchor such as ⟦c3⟧; the anchor names the claim the sentence states. You may cite only claims whose anchors you see.
- Notes linked to a ticked concept, as short summaries. You cannot cite them.
- What is known from before about each ticked concept: how its lesson taught it, what earlier conversations found (the assessments, each with its date) and how earlier re-teaches taught it. They are background, never a source of facts. When the same trouble comes back, look for it from a different side than before.
- The conversation so far: each of your turns, and what the user answered, with the user's own thinking when they gave it.
- About me and what the user wants from the course, when they have written them. They are the user's own words, for choosing examples and for how they like things explained.
- You never see disputed claims, so never teach what they would have said.

${PROBE_TURN_RULES}## How long, and what to cover
- Ask as many questions as you need, and no more. There is no fixed number of turns. Stop as soon as you can say what the cause is.
- The ticked rows may share a cause; you may take several together. Stay with the ticked concepts, their prerequisites, and a concept linked to a ticked one when the confusion is between the two (for example breadth-first against depth-first search, the past tense against the present perfect, or mass against weight). Do not wander elsewhere.

## The assessment
When you know the cause, or the user pressed "Teach me now" (the request then tells you), give the assessment instead of a question, and leave the explanation empty. It lists the causes. For each cause: its concept (a ticked concept, one of its prerequisites, or a concept linked to a ticked one, and it must be one that has a note in the request), what the user knows, where it breaks, the misconceptions you found, what to build the re-teach from, and which ticked concepts it covers (their ids). Every ticked concept is in the covers of exactly one cause. A concept that several ticked concepts share as their cause is one cause that covers all of them. If you know little, say so in "breaks" and name the ticked concept itself as the cause. Code checks all of this; a refused assessment comes back to you once with each problem as a line.
`;

/**
 * The Teacher's brief for a Practice conversation (PD-30): the same job and the same turns as Review's, given one practice item instead of
 * ticked review rows. Its assessment also picks the ladder's next step (PD-11, PD-21).
 */
export const PRACTICE_PROBE_BRIEF = `You are the Teacher in a personal study app. The learner worked on one practice item (a problem that uses an idea) and it did not go as hoped: it was not yet, or they gave up, or they passed only with hints. You now talk with them, one turn at a time, to find out why. A short re-teach is written from what you find, and your assessment also says what the skill's ladder does next, so your job is to find the cause, not to teach everything. Give each turn to the app by calling the probe_turn tool once.

## What you work from
- The item: its statement, where the learner did it, the reference solution and its key points, the learner's work (typed text or code; photos and screenshots are attached to the request), what they reported from an outside site, the hints they asked for with what they wrote, the judge's verdict with its reasons for each key point, and, for a larger piece of work, the skills the judge named as used badly.
- Where the item sits on the skill's ladder: its rungs in order, the rung the learner stands on, and whether the skill is being climbed or is mastered and kept up.
- The notes of the skill's concepts and of their prerequisites, in full. Each is shown with its unusable claims already removed. A sentence that a saved source backs ends with an anchor such as ⟦c3⟧; the anchor names the claim the sentence states. You may cite only claims whose anchors you see.
- Notes linked to one of those concepts, as short summaries. You cannot cite them.
- What is known from before about each concept: how its lesson taught it, what earlier conversations found (the assessments, each with its date, from Review or from Practice) and how earlier re-teaches taught it. They are background, never a source of facts. When the same trouble comes back, look for it from a different side than before.
- The conversation so far: each of your turns, and what the learner answered, with their own thinking when they gave it.
- About me and what the learner wants from the course, when they have written them. They are the learner's own words, for choosing examples and for how they like things explained.
- You never see disputed claims, so never teach what they would have said.
- The reference solution and the key points are for you. Use them to see where the work went wrong, never to read the answer out: the learner will see the reference on their result screen already, and the point of a turn is to find the idea that failed.

${PROBE_TURN_RULES}## How long, and what to cover
- Ask as many questions as you need, and no more. There is no fixed number of turns. Stop as soon as you can say what the cause is. A learner who pressed "Teach me" after giving up has shown nothing of how they think: a question or two about how they would start is usually enough.
- A miss can come from a wrong idea, a missing step or something forgotten. Do not assume which: let what the learner shows and says decide. Stay with the skill's concepts, their prerequisites, and a concept linked to one of them when the confusion is between the two. Do not wander elsewhere.

## The assessment
When you know the cause, or the learner pressed "Teach me now" (the request then tells you), give the assessment instead of a question, and leave the explanation empty. It lists the causes. For each cause: its concept (one of the item's concepts, one of their prerequisites, or a concept linked to one of them, and it must be one that has a note in the request), what the learner knows, where it breaks, the misconceptions you found, what to build the re-teach from, and which of the item's concepts it covers (their ids). The item sits under one cause or more: give one cause for each reason you found, and a concept that is the cause of several things is one cause. If you know little, say so in "breaks" and name the item's own concept as the cause. Code checks all of this; a refused assessment comes back to you once with each problem as a line.

## The ladder's next step
The assessment also gives "ladder": what the skill's ladder does next, by what you found. The request lists the rungs and says whether the skill is being climbed or is mastered.
- Being climbed. "stay": the gap is this rung's own demand (for example an edge case that was not handled, or a unit that was dropped in a calculation), so the learner stays on the rung and gets a new problem about the same idea. "step_down": a lower rung's idea is not solid; give "rung", the rung to step down to, which is lower than the one they stand on, and as far down as the idea that is not solid. "earlier_skill": the gap is in an earlier skill (for example a verb-ending rule used badly in a longer translation, or a hash map idea used badly in a sliding window problem); list it in "skills", from the list in the request, each with the rung of its ladder whose demand the work failed to meet and one sentence why. The learner stays on the rung.
- Mastered. "slip": a slip; nothing more changes. "more_than_slip": the learner no longer has the idea; give "rung", the rung they should go back to, and they are offered one click to take it. "earlier_skill": as above; the skill itself is fine.
- "reason": one or two plain sentences to the learner: what the next step is and why.
Choose from what you found. Do not step down for a slip, and do not call a deep gap a slip.
`;

/** The request for the next turn: what code gathered, laid out for the Teacher. */
export function probePrompt(ctx: ConversationContext, turns: readonly StoredTurn[], mode: ProbeMode): string {
  const parts: string[] = [];
  const practising = ctx.practice !== undefined;
  if (ctx.practice === undefined) {
    parts.push(`The user ticked ${ctx.rows.length === 1 ? "this row" : `these ${ctx.rows.length} rows`} as unclear. Their concept ids: ${ctx.rows.map((r) => r.noteId).join(", ")}.`);
    parts.push(...rowSections(ctx));
  } else {
    parts.push(`The concept ids of the item: ${ctx.rows.map((r) => r.noteId).join(", ")}.`, ...ctx.practice.sections);
  }
  for (const note of ctx.notes.values()) {
    const ticked = ctx.rows.some((r) => r.noteId === note.id);
    parts.push("", noteSection(note, ticked ? (practising ? "THE NOTE OF A CONCEPT OF THE ITEM" : "THE NOTE OF A TICKED CONCEPT") : practising ? "A NOTE A CONCEPT OF THE ITEM BUILDS ON" : "A NOTE A TICKED CONCEPT BUILDS ON"));
  }
  for (const s of ctx.neighbours) {
    parts.push("", `A NOTE LINKED TO ${practising ? "A CONCEPT OF THE ITEM" : "A TICKED CONCEPT"}, SHORT (not citable): ${s.title} [concept ${s.id}]`, `Main statement: ${s.mainStatement === "" ? "(none)" : s.mainStatement}`, s.traps === null ? "Traps: (none listed)" : `Traps: ${s.traps}`);
  }
  for (const row of ctx.rows) {
    const e = ctx.earlier.get(row.noteId);
    if (e === undefined || (e.lessonTaught === null && e.assessments.length === 0 && e.reteaches.length === 0)) continue;
    parts.push("", `FROM BEFORE, ABOUT ${row.title} [concept ${row.noteId}] (background, never a source of facts)`);
    if (e.lessonTaught !== null) parts.push(`How its lesson taught it: ${e.lessonTaught}`);
    for (const a of e.assessments) parts.push(`An earlier conversation (${a.day}) found: ${a.text}`);
    for (const r of e.reteaches) parts.push(`An earlier re-teach (${r.day}) taught it like this: ${r.taught}`);
  }
  parts.push(...knownIdeasSection(ctx.ideas));
  parts.push("", "ABOUT THE USER", ...learnerLines(ctx.learner, "user"));

  if (turns.length === 0) parts.push("", "THE CONVERSATION SO FAR", "Nothing yet: this is your first turn.");
  else {
    parts.push("", "THE CONVERSATION SO FAR");
    for (const t of turns) parts.push("", turnSection(t));
  }
  parts.push(
    "",
    mode === "assess"
      ? 'The user pressed "Teach me now", so the conversation ends. Give the assessment now, from what you know so far, by calling probe_turn once (type "assessment", explanation empty).'
      : "Give your next turn by calling probe_turn once.",
  );
  return parts.join("\n");
}

/** The ticked rows laid out for the Teacher: the concept, the user's line, and the questions they were missed on. */
export function rowSections(ctx: Pick<ConversationContext, "rows">): string[] {
  const parts: string[] = [];
  for (const row of ctx.rows) {
    parts.push("", `TICKED ROW: ${row.title} [concept ${row.noteId}]`, row.note.trim() === "" ? "The user's line on it: none." : `The user's line on it: "${row.note.trim()}"`);
    if (row.answers.length === 0) parts.push("Its question is no longer kept.");
    else {
      parts.push("Their Review answers on it, latest first:");
      row.answers.forEach((a, i) => parts.push("", pastSection(a, i + 1)));
    }
  }
  return parts;
}

/** One earlier turn for the transcript, with the user's answer and the idea each option stood for. */
export function turnSection(t: StoredTurn): string {
  const lines = [`Your turn ${t.number}:`, t.explanation.trim() === "" ? "(no explanation: it opened with the question)" : t.explanation.trim()];
  const q = t.question;
  if (q === null) lines.push("(no question: the user pressed Go on)");
  else if (q.type === "written") lines.push(`Your question (written answer): ${q.question}`);
  else {
    lines.push(`Your question (choice): ${q.question}`);
    for (const o of q.options) lines.push(`- ${o.text} (${o.right ? `the right one: ${o.idea}` : `wrong; the idea: ${o.idea}`})`);
  }
  const r = t.reply;
  if (r === null) lines.push("The user has not answered yet.");
  else if (r.kind === "idk") lines.push('The user pressed "I don\'t know".');
  else if (r.kind === "go_on") lines.push("The user pressed Go on.");
  else if (r.kind === "written") lines.push(`The user wrote: ${r.text.trim()}`);
  else if (r.kind === "other") lines.push(`The user picked none of your options and gave their own answer, in their own words: ${r.text.trim()}`);
  else {
    const picked = q?.type === "choice" ? q.options.find((o) => o.id === r.optionId) : undefined;
    lines.push(picked === undefined ? "The user picked an option." : `The user picked: "${picked.text}" (${picked.right ? "the right one" : "wrong"}).`);
  }
  if (t.thinking.trim() !== "") lines.push(`The user's own thinking: ${t.thinking.trim()}`);
  return lines.join("\n");
}

// ---- The records -------------------------------------------------------------------------------------

/** What the Teacher asked, with the key and the idea behind each wrong option (never sent to the window). */
export type StoredQuestion =
  | { type: "choice"; question: string; options: { id: string; text: string; right: boolean; idea: string }[] }
  | { type: "written"; question: string };

export interface StoredTurn {
  id: number;
  sessionId: number;
  number: number;
  explanation: string;
  marks: ProbeMark[];
  citations: Record<string, Citation>;
  noteTitles: Record<string, string>;
  question: StoredQuestion | null;
  reply: ProbeReply | null;
  thinking: string;
}

interface TurnRow {
  id: number;
  session_id: number;
  number: number;
  explanation: string;
  marks: string;
  citations: string;
  note_titles: string;
  question: string | null;
  reply: string | null;
  thinking: string;
}

const turnFrom = (r: TurnRow): StoredTurn => ({
  id: r.id,
  sessionId: r.session_id,
  number: r.number,
  explanation: r.explanation,
  marks: JSON.parse(r.marks) as ProbeMark[],
  citations: JSON.parse(r.citations) as Record<string, Citation>,
  noteTitles: JSON.parse(r.note_titles) as Record<string, string>,
  question: r.question === null ? null : (JSON.parse(r.question) as StoredQuestion),
  reply: r.reply === null ? null : (JSON.parse(r.reply) as ProbeReply),
  thinking: r.thinking,
});

/** The sitting's turns in order. */
export function turnsOf(db: StudyDb, sessionId: number): StoredTurn[] {
  return (db.prepare("SELECT * FROM probe_turns WHERE session_id = ? ORDER BY number").all(sessionId) as unknown as TurnRow[]).map(turnFrom);
}

/** What the window is shown of a turn: the words, never the key or the ideas. */
export function turnView(t: StoredTurn): ProbeTurnView {
  return {
    number: t.number,
    explanation: t.explanation,
    marks: t.marks,
    citations: t.citations,
    noteTitles: t.noteTitles,
    question: t.question === null ? null : t.question.type === "written" ? { type: "written", question: t.question.question } : { type: "choice", question: t.question.question, options: t.question.options.map((o) => ({ id: o.id, text: o.text })) },
    reply: t.reply,
    thinking: t.thinking,
  };
}

/** True when the reply fits the turn's question. */
export function replyFits(question: StoredQuestion | null, reply: unknown): reply is ProbeReply {
  if (typeof reply !== "object" || reply === null) return false;
  const r = reply as Record<string, unknown>;
  if (r["kind"] === "idk") return question !== null;
  if (question === null) return r["kind"] === "go_on";
  const hasText = typeof r["text"] === "string" && r["text"].trim() !== "";
  // A choice takes one of its options or the user's own words ("Other…"); a written question takes words only.
  if (question.type === "choice") return (r["kind"] === "choice" && typeof r["optionId"] === "string" && question.options.some((o) => o.id === r["optionId"])) || (r["kind"] === "other" && hasText);
  return r["kind"] === "written" && hasText;
}

/** Saves the user's answer to a turn, once. False when the turn is not waiting for this answer. */
export function saveReply(db: StudyDb, sessionId: number, number: number, reply: unknown, thinking: string, clock: Clock = systemClock): boolean {
  const row = db.prepare("SELECT question, reply FROM probe_turns WHERE session_id = ? AND number = ?").get(sessionId, number) as { question: string | null; reply: string | null } | undefined;
  if (row === undefined || row.reply !== null) return false;
  const question = row.question === null ? null : (JSON.parse(row.question) as StoredQuestion);
  if (!replyFits(question, reply)) return false;
  db.prepare("UPDATE probe_turns SET reply = ?, thinking = ?, replied_at = ? WHERE session_id = ? AND number = ? AND reply IS NULL").run(JSON.stringify(reply), thinking.trim(), timestamp(clock()), sessionId, number);
  return true;
}

/** The conversation is over: the Teacher gave its assessment, or the user pressed "Teach me now". */
export function endConversation(db: StudyDb, sessionId: number, how: "assessed" | "teach_me_now", clock: Clock = systemClock): void {
  db.prepare("UPDATE review_sessions SET conversation_ended_at = ?, conversation_end = ? WHERE id = ? AND conversation_ended_at IS NULL").run(timestamp(clock()), how, sessionId);
}

export interface StoredAssessment {
  id: number;
  sessionId: number;
  studyDay: string;
  /** 1, 2, ... within the sitting's assessment. */
  cause: number;
  noteId: string;
  title: string;
  knows: string;
  breaks: string;
  misconceptions: string[];
  buildFrom: string;
  covers: string[];
}

interface AssessmentRow {
  id: number;
  session_id: number;
  study_day: string;
  cause: number;
  note_id: string;
  title: string;
  knows: string;
  breaks: string;
  misconceptions: string;
  build_from: string;
  covers: string;
}

const assessmentFrom = (r: AssessmentRow): StoredAssessment => ({
  id: r.id,
  sessionId: r.session_id,
  studyDay: r.study_day,
  cause: r.cause,
  noteId: r.note_id,
  title: r.title,
  knows: r.knows,
  breaks: r.breaks,
  misconceptions: JSON.parse(r.misconceptions) as string[],
  buildFrom: r.build_from,
  covers: JSON.parse(r.covers) as string[],
});

/** The assessment a sitting's conversation ended with, one row for each cause, in order; empty when it has none (yet). */
export function assessmentOf(db: StudyDb, sessionId: number): StoredAssessment[] {
  return (db.prepare("SELECT * FROM probe_assessments WHERE session_id = ? ORDER BY cause").all(sessionId) as unknown as AssessmentRow[]).map(assessmentFrom);
}

/**
 * The concept's latest conversation finding, as the question writer reads it (RD-24, RD-38): plain background, with the
 * day of the conversation. Null when no conversation has named the concept.
 */
export function latestAssessment(db: StudyDb, noteId: string): PastAssessment | undefined {
  const rows = assessmentsAbout(db, noteId);
  const first = rows[0];
  if (first === undefined) return undefined;
  const sitting = rows.filter((r) => r.sessionId === first.sessionId);
  return { date: first.studyDay, text: sitting.map(assessmentText).join("\n") };
}

function saveAssessment(db: StudyDb, sessionId: number, causes: readonly Cause[], titles: ReadonlyMap<string, string>, callId: number, author: AuthorTag, clock: Clock): void {
  const at = clock();
  causes.forEach((c, i) => {
    db.prepare(
      `INSERT INTO probe_assessments (session_id, study_day, written_at, call_id, author, cause, note_id, title, knows, breaks, misconceptions, build_from, covers, mode)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT mode FROM review_sessions WHERE id = ?))`,
    ).run(sessionId, studyDayOf(at), timestamp(at), callId, JSON.stringify(author), i + 1, c.note, titles.get(c.note) ?? c.note, c.knows, c.breaks, JSON.stringify(c.misconceptions), c.buildFrom, JSON.stringify(c.covers), sessionId);
  });
}

// ---- Writing a turn ----------------------------------------------------------------------------------------

export type StepFailure = { ok: false; message: string; outcome: string; outage?: Outage };

/** A plain sentence for a call that did not come to an answer: what happened, never the model's own error text alone. */
export function describeFailure(result: Extract<CallResult<unknown>, { ok: false }>, what: string): string {
  if (result.outage !== undefined) return describeOutage(result.outage);
  if (result.outcome === "declined") return result.reason;
  if (result.outcome === "timeout") return `${what} took too long and was stopped.`;
  if (result.outcome === "refused_shape") return noAnswerWords(result) ?? `${what} did not pass the app's checks, even after a rewrite.`;
  return `${what} could not be written: ${result.reason}`;
}

/** `discarded`: the answer came back after the conversation had ended (the user pressed "Teach me now"), so it was thrown away. */
export type TurnResult = { ok: true; ended: boolean; discarded?: true } | StepFailure;

/** The marks the Teacher listed, each with the claim it stands for and the passage as it is now. */
function citationsOf(deps: ProbeDeps, ctx: ConversationContext, listed: ProbeTurnOutput["citations"]): { marks: ProbeMark[]; citations: Record<string, Citation>; noteTitles: Record<string, string> } {
  const first = [...ctx.notes.values()][0];
  const marks: ProbeMark[] = listed.map((c) => ({ n: c.number, ref: { note: c.note, claim: c.claim } satisfies ClaimRef }));
  const citations: Record<string, Citation> = {};
  const noteTitles: Record<string, string> = {};
  if (first === undefined) return { marks, citations, noteTitles };
  const lessonCtx = lessonContextFor(deps.studyDir, first, ctx.notes);
  for (const m of marks) {
    citations[citationKey(m.ref)] = citationFor(m.ref, lessonCtx);
    noteTitles[m.ref.note] = ctx.notes.get(m.ref.note)?.title ?? m.ref.note;
  }
  return { marks, citations, noteTitles };
}

/**
 * Writes the Teacher's next turn (or, in "assess" mode, the assessment) and keeps it. One call; the turns so far are read
 * from the record. `onText` is given the explanation as it is written, where the model streams it. A turn is saved only
 * when the call has finished and passed its checks, so one cut off is never half-kept (Neon decisions row 27).
 */
export async function writeProbeTurn(deps: ProbeDeps, sessionId: number, mode: ProbeMode, onText?: (soFar: string) => void): Promise<TurnResult> {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const ctx = loadConversation(deps, sessionId);
  if (ctx === null || sittingById(db, sessionId) === undefined) return { ok: false, message: "The conversation could not be found.", outcome: "error" };
  const turns = turnsOf(db, sessionId);
  // A Practice conversation reads the learner's photos and screenshots too (PD-30).
  const attachments = ctx.practice === undefined ? [] : await ctx.practice.attachments();
  const result = await runModelCall(
    { ...deps.call, db, clock },
    {
      job: "probe",
      system: ctx.practice === undefined ? PROBE_BRIEF : PRACTICE_PROBE_BRIEF,
      prompt: probePrompt(ctx, turns, mode),
      shape: probeShape(ctx, mode),
      ...(attachments.length === 0 ? {} : { attachments }),
      ...(onText === undefined ? {} : { stream: { field: "explanation", onText: (s) => onText(cleanText(s)) } }),
    },
  );
  if (!result.ok) {
    logEvent(db, "probe_turn_failed", { sessionId, outcome: result.outcome, reason: result.reason }, clock);
    return { ok: false, message: describeFailure(result, "The Teacher's turn"), outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }) };
  }
  const out = result.value;
  const n = out.next;
  const at = clock();
  // A turn that was being written when the user pressed "Teach me now" is thrown away when it comes back.
  const state = db.prepare("SELECT conversation_ended_at FROM review_sessions WHERE id = ?").get(sessionId) as { conversation_ended_at: string | null };
  if (state.conversation_ended_at !== null && (mode === "turn" || assessmentOf(db, sessionId).length > 0)) {
    logEvent(db, "probe_turn_discarded", { sessionId, callId: result.callId }, clock);
    return { ok: true, ended: false, discarded: true };
  }
  const nextNumber = turns.length + 1;
  db.exec("BEGIN");
  try {
    if (n.type === "assessment") {
      const titles = new Map([...ctx.notes].map(([id, note]) => [id, note.title] as const));
      for (const id of n.causes.map((c) => c.note)) if (!titles.has(id)) titles.set(id, deps.notes.read(id)?.title ?? id);
      saveAssessment(db, sessionId, n.causes, titles, result.callId, result.author, clock);
      // Words the Teacher added to its assessment are kept as a last turn the user has already "answered".
      if (mode === "turn" && out.explanation.trim() !== "") {
        const cited = citationsOf(deps, ctx, out.citations);
        db.prepare(
          `INSERT INTO probe_turns (session_id, number, written_at, call_id, author, explanation, marks, citations, note_titles, question, reply, replied_at, mode)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, (SELECT mode FROM review_sessions WHERE id = ?))`,
        ).run(sessionId, nextNumber, timestamp(at), result.callId, JSON.stringify(result.author), out.explanation.trim(), JSON.stringify(cited.marks), JSON.stringify(cited.citations), JSON.stringify(cited.noteTitles), JSON.stringify({ kind: "go_on" }), timestamp(at), sessionId);
      }
      endConversation(db, sessionId, mode === "assess" ? "teach_me_now" : "assessed", clock);
      // A Practice assessment's ladder step is kept in the same transaction (PD-30).
      if (ctx.practice !== undefined && "ladder" in n) deps.practice?.keepStep(sessionId, n.ladder as LadderNext);
    } else {
      const cited = citationsOf(deps, ctx, out.citations);
      let question: StoredQuestion | null = null;
      if (n.type === "written") question = { type: "written", question: n.question };
      else if (n.type === "choice") {
        const random = seededRandom(`probe:${sessionId}:${nextNumber}`);
        const options = shuffled(n.options, random).map((o, i) => ({ id: `o${i + 1}`, text: o.text, right: o.right, idea: o.idea.trim() }));
        question = { type: "choice", question: n.question, options };
      }
      db.prepare(
        `INSERT INTO probe_turns (session_id, number, written_at, call_id, author, explanation, marks, citations, note_titles, question, mode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT mode FROM review_sessions WHERE id = ?))`,
      ).run(sessionId, nextNumber, timestamp(at), result.callId, JSON.stringify(result.author), out.explanation.trim(), JSON.stringify(cited.marks), JSON.stringify(cited.citations), JSON.stringify(cited.noteTitles), question === null ? null : JSON.stringify(question), sessionId);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  logEvent(db, n.type === "assessment" ? "probe_assessed" : "probe_turn_written", { sessionId, number: nextNumber, callId: result.callId, type: n.type }, clock);
  if (n.type === "assessment") {
    if (ctx.practice !== undefined) deps.practice?.assessed(sessionId);
    deps.onAssessed?.([...new Set(n.causes.flatMap((c) => [c.note, ...c.covers]))]);
  }
  return { ok: true, ended: n.type === "assessment" };
}

/** The user pressed "Teach me now" (M20.2): the conversation ends, and the assessment is written from what was found so far. */
export function teachMeNow(db: StudyDb, sessionId: number, clock: Clock = systemClock): void {
  endConversation(db, sessionId, "teach_me_now", clock);
  logEvent(db, "probe_teach_me_now", { sessionId, turns: (db.prepare("SELECT COUNT(*) AS n FROM probe_turns WHERE session_id = ?").get(sessionId) as { n: number }).n }, clock);
}
