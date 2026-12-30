// The re-teach (RD-39, RD-40).
//
// When the conversation ends, the re-teach is written once, in one call: a list of units, one for each cause the assessment
// found, each naming its concept and the ticked rows it covers. A unit is a lesson in v2's lesson format (headings, text roles,
// examples, citations), checked the way a lesson is, and drawn by the lesson page's own components. It may hold practice
// questions where the Teacher judges they help, none required; their feedback shows at once and nothing is recorded.
//
// It is kept until finished: a re-teach left half-read opens where the user stopped, and one that could not be written
// (Claude could not be reached) is written when the user takes the conversation up again, without redoing it. Finishing it
// closes the misses and ticked passes it covers (RD-42). The next day's Review question is the real test; there are no
// rechecks (RD-41).
import * as z from "zod/v4";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import { bylineFromJson, type Byline } from "../../shared/byline.ts";
import { mergeAnswer, questionsOf, type Answers } from "../../shared/lesson.ts";
import type { ReteachUnitView, StoredUnit, TickedConcept } from "../../shared/probe.ts";
import { runModelCall } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { buildLesson, checkLesson, lessonBlockSchema, lessonBlockSchemaWithCode, lessonSchema } from "../teach/lesson-shape.ts";
import { openCodeTool, withCodeRules, type CodeRuns } from "../containers/code-tool.ts";
import { learnerLines } from "../teach/learner-context.ts";
import { alsoUsesField, alsoUsesProblems, knownIdeasSection } from "../teach/course-ideas.ts";
import { noteSection } from "../teach/prompt.ts";
import { SKILL_HARD_RULES, SKILL_LAYOUT, SKILL_QUESTIONS } from "../teach/skill.ts";
import { closeRows, openDifficulties } from "./difficulties.ts";
import { lessonContextFor } from "./note-context.ts";
import {
  assessmentOf,
  describeFailure,
  loadConversation,
  rowSections,
  tickedRowsOf,
  turnSection,
  turnsOf,
  writeProbeTurn,
  type ConversationContext,
  type ProbeDeps,
  type StepFailure,
  type StoredAssessment,
} from "./probe.ts";

// ---- What the Teacher writes -------------------------------------------------------------

function reteachSchemaFor(withChecked: boolean) {
  const unit = z.object({
    cause: z.number().int().min(1).describe("The number of the cause this unit teaches, from the list of causes in the request."),
    win: lessonSchema.shape.win,
    goalLine: lessonSchema.shape.goalLine,
    taught: lessonSchema.shape.taught,
    blocks: z.array(withChecked ? lessonBlockSchemaWithCode : (lessonBlockSchema as typeof lessonBlockSchemaWithCode)).min(1).describe("The unit, in order. Headings open its parts; the first block that is not a heading is text."),
  });
  return z.object({
    units: z.array(unit).min(1).describe("One unit for each cause, in the order the user should read them (a prerequisite before what builds on it)."),
    alsoUses: alsoUsesField("the re-teach"),
  });
}

/** The re-teach's format without the code tool, and with it (a worked-out source may say "checked"). */
export const reteachSchema = reteachSchemaFor(false);
export const reteachSchemaWithCode = reteachSchemaFor(true);

export type ReteachOutput = z.infer<typeof reteachSchemaWithCode>;

export interface ReteachContext extends ConversationContext {
  /** The assessment's causes, in order; the unit for cause 1 teaches the first. */
  causes: StoredAssessment[];
}

/** The problems code finds in what the Teacher wrote: one unit for each cause, and each unit's blocks checked as a lesson's are (the lesson's 60-block guard included; no count of questions). */
export function checkReteach(out: ReteachOutput, ctx: Pick<ReteachContext, "causes" | "notes" | "ideas">, codeRuns?: CodeRuns): string[] {
  const problems: string[] = [];
  const counts = new Map<number, number>();
  out.units.forEach((u, i) => {
    counts.set(u.cause, (counts.get(u.cause) ?? 0) + 1);
    if (u.cause > ctx.causes.length) problems.push(`units.${i}.cause: there is no cause ${u.cause}; the causes are numbered 1 to ${ctx.causes.length}`);
    for (const p of checkLesson(u, { notes: ctx.notes }, { countQuestions: false, ...(codeRuns === undefined ? {} : { codeRuns }) })) problems.push(`units.${i}.${p}`);
  });
  ctx.causes.forEach((_, i) => {
    const n = counts.get(i + 1) ?? 0;
    if (n !== 1) problems.push(`units: cause ${i + 1} has ${n} units; write exactly one unit for each cause`);
  });
  // A unit may teach a cause's concept the user has not learned yet: that is what the re-teach is for.
  const taught = new Set(ctx.causes.map((c) => c.noteId));
  problems.push(...alsoUsesProblems(out.alsoUses?.filter((id) => !taught.has(id)), ctx.ideas, "the re-teach"));
  return problems;
}

export function reteachShape(ctx: Pick<ReteachContext, "causes" | "notes" | "ideas">, onProblems?: (problems: string[]) => void, codeRuns?: CodeRuns) {
  return defineShape({
    name: "write_reteach",
    description: "Give the finished re-teach: one unit for each cause, each a short lesson. Call it once, when it is complete.",
    schema: codeRuns === undefined ? (reteachSchema as typeof reteachSchemaWithCode) : reteachSchemaWithCode,
    extraChecks: (value) => {
      const problems = checkReteach(value, ctx, codeRuns);
      if (problems.length > 0) onProblems?.(problems);
      return problems;
    },
  });
}

// ---- The brief and the request ---------------------------------------------------------------------

export const RETEACH_BRIEF = `You are the Teacher in a personal study app. The user missed some Review questions and ticked them as unclear. You talked with them to find out why, and the conversation found one or more causes. Now write the re-teach: one unit for each cause, each a short lesson aimed at that cause. Give it to the app by calling the write_reteach tool once, when every unit is complete.

## What you work from
- The causes: the assessment of the conversation, numbered. Each has its concept, what the user knows, where it breaks, the misconceptions found, what to build from, and the ticked concepts it covers.
- The ticked rows (the Review questions the user missed, with their key and what they gave, and the line they wrote), and the conversation itself: what you said, what they answered and what they thought.
- The notes of the causes' concepts, of the ticked concepts and of their prerequisites, in full. Each is shown with its unusable claims already removed. A sentence that a saved source (or a computation, or reasoning from other claims) backs ends with an anchor such as ⟦c3⟧; the anchor names the claim the sentence states. You may cite only claims whose anchors you see. A sentence with no anchor is the note writer's own explanation, link or example: you may use it to teach, and you may rest a line, or an answer key, on it with the source "note-text" (the note's id).
- What is known from before about each concept involved: how its lesson taught it, what earlier conversations found (with their dates), and the earlier re-teaches themselves. They are background, never a source of facts. When a concept has been re-taught before and the user missed it again, teach it another way: smaller steps, a contrast, a worked example, or a weaker prerequisite. Do not repeat what did not work.
- About me and what the user wants from the course, when they have written them. They are the user's own words, for choosing examples, for pitching the unit and for how they like things explained.
- You never see disputed claims, and you must not teach what they would have said.

## One unit for each cause
- Write exactly one unit for each cause, and say which cause it is in the cause field. A concept that several ticked concepts share as their cause is one cause and so one unit: it is taught once.
- A unit teaches its cause's concept and is aimed at what the conversation found. Start from what the user knows and what to build from. Speak directly to each misconception: show why it fails and what is true instead. Do not teach what the user already has.
- The unit is a lesson in the app's lesson format (see the rules below), short and finishable quickly, with one clear win said in a sentence ("You will be able to ..."). A repeated miss is taught another way.
- A unit's questions may use what the unit teaches and also what the conversation found the user knows and can build from.
- A unit may have practice questions where you judge they help, and none are required. The learner gets up to three tries, their feedback shows once a question is done, and nothing is recorded: they are help, not a test. How many to write is your judgement; the lesson's count of two to seven does not apply here. A unit with no question is fine.
- An idea the request lists as not learned yet is not the user's to use, its terms and its notation included, even where a note uses it: leave it out, or explain the little the unit needs of it. When it is a cause's own concept, the unit teaches it.
- Order the units so that a prerequisite comes before what builds on it.
- Do not talk about "the conversation" or "the assessment" or "your ticked rows" in the unit; teach the idea.

`;

/**
 * The brief for a Practice re-teach (PD-30): the same unit for each cause, written from a practice item the learner did not get right
 * instead of from Review questions.
 */
export const PRACTICE_RETEACH_BRIEF = RETEACH_BRIEF.replace(
  "The user missed some Review questions and ticked them as unclear. You talked with them to find out why, and the conversation found one or more causes.",
  "The learner worked on a practice item that did not go as hoped (it was not yet, they gave up, or they passed only with hints). You talked with them to find out why, and the conversation found one or more causes.",
)
  .replace(
    "- The ticked rows (the Review questions the user missed, with their key and what they gave, and the line they wrote), and the conversation itself",
    "- The practice item (its statement, the learner's work, the judge's verdict and reasons, and where it sits on the skill's ladder), and the conversation itself",
  )
  .replace("each a short lesson aimed at that cause.", "each a short lesson aimed at that cause. The learner will go straight back to a new problem on the same idea, so teach the idea they were missing, not the problem they met.")
  .replace("and the ticked concepts it covers.", "and the concepts of the item it covers.")
  .replace("of the causes' concepts, of the ticked concepts and of their prerequisites", "of the causes' concepts, of the item's concepts and of their prerequisites")
  .replace("A concept that several ticked concepts share as their cause is one cause and so one unit: it is taught once.", "A concept that is the cause of several things is one cause and so one unit: it is taught once.")
  .replace("Do not talk about \"the conversation\" or \"the assessment\" or \"your ticked rows\" in the unit; teach the idea.", "Do not talk about \"the conversation\" or \"the assessment\" or \"the item\" in the unit; teach the idea.");

const WHAT_TO_WRITE = `## What to write in each field
- units: one for each cause. In each: cause (its number), win (one sentence, "You will be able to ..."), goalLine (one line tying the concept to what the user wants from the course when the tie is real, otherwise an empty string), taught (a short record for later teaching: what the unit explained and showed how to do, saying what was given and what was found from it, then the example in a few words; a record, never a source), and blocks (the unit, in order; kinds: heading, text with an optional role and title, example, reveal, question, excerpt).
- alsoUses: the ids of the course's other ideas a reader must know to follow the units and answer their questions, from the lists in the request. An idea a unit itself explains where it uses it does not count.
`;

export const RETEACH_SYSTEM = `${RETEACH_BRIEF}${SKILL_HARD_RULES}${SKILL_LAYOUT}${SKILL_QUESTIONS}${WHAT_TO_WRITE}`;
/** The system instructions of a Practice re-teach: the same rules, with the Practice brief (PD-30). */
export const PRACTICE_RETEACH_SYSTEM = `${PRACTICE_RETEACH_BRIEF}${SKILL_HARD_RULES}${SKILL_LAYOUT}${SKILL_QUESTIONS}${WHAT_TO_WRITE}`;

/** The request: the causes, the rows, the conversation, the notes and what is known from before, laid out for the Teacher. */
export function reteachPrompt(ctx: ReteachContext, turnsSoFar: ReturnType<typeof turnsOf>): string {
  const parts: string[] = [`Write the re-teach: one unit for each of the ${ctx.causes.length} ${ctx.causes.length === 1 ? "cause" : "causes"} below.`];
  ctx.causes.forEach((c, i) => {
    parts.push(
      "",
      `CAUSE ${i + 1}: ${c.title} [concept ${c.noteId}]`,
      `Ticked concepts it covers: ${c.covers.map((id) => ctx.rows.find((r) => r.noteId === id)?.title ?? id).join(", ")} (${c.covers.join(", ")})`,
      `What the user knows: ${c.knows}`,
      `Where it breaks: ${c.breaks}`,
      c.misconceptions.length === 0 ? "Misconceptions found: none named." : `Misconceptions found:\n${c.misconceptions.map((m) => `- ${m}`).join("\n")}`,
      `What to build from: ${c.buildFrom}`,
    );
  });
  parts.push(...(ctx.practice === undefined ? rowSections(ctx) : ctx.practice.sections));
  for (const note of ctx.notes.values()) {
    const cause = ctx.causes.some((c) => c.noteId === note.id);
    const ticked = ctx.rows.some((r) => r.noteId === note.id);
    parts.push("", noteSection(note, cause ? "THE NOTE OF A CAUSE'S CONCEPT" : ticked ? (ctx.practice === undefined ? "THE NOTE OF A TICKED CONCEPT" : "THE NOTE OF A CONCEPT OF THE ITEM") : "A NOTE THEY BUILD ON"));
  }
  for (const [noteId, e] of ctx.earlier) {
    if (e.lessonTaught === null && e.assessments.length === 0 && e.reteaches.length === 0) continue;
    const title = ctx.notes.get(noteId)?.title ?? ctx.rows.find((r) => r.noteId === noteId)?.title ?? noteId;
    parts.push("", `FROM BEFORE, ABOUT ${title} [concept ${noteId}] (background, never a source of facts)`);
    if (e.lessonTaught !== null) parts.push(`How its lesson taught it: ${e.lessonTaught}`);
    for (const a of e.assessments) parts.push(`An earlier conversation (${a.day}) found: ${a.text}`);
    for (const r of e.reteaches) parts.push(`An earlier re-teach (${r.day}), in full:\n${r.text}`);
  }
  parts.push(...knownIdeasSection(ctx.ideas));
  parts.push("", "ABOUT THE USER", ...learnerLines(ctx.learner, "user", ", so leave goalLine empty"));
  parts.push("", "THE CONVERSATION", turnsSoFar.length === 0 ? "The user pressed \"Teach me now\" before any turn was answered." : "");
  for (const t of turnsSoFar) parts.push("", turnSection(t));
  parts.push("", "Give the finished re-teach by calling write_reteach once.");
  return parts.join("\n");
}

// ---- The records -------------------------------------------------------------------------------------

export interface StoredReteach {
  id: number;
  sessionId: number;
  studyDay: string;
  units: StoredUnit[];
  answers: Record<number, Answers>;
  unitAt: number;
  state: "written" | "finished";
  /** Who wrote the re-teach and when; every unit of it shares this. */
  byline: Byline;
}

interface Row {
  id: number;
  session_id: number;
  study_day: string;
  units: string;
  answers: string;
  unit_at: number;
  state: "written" | "finished";
  author: string;
  written_at: string;
}

const from = (r: Row): StoredReteach => ({
  id: r.id,
  sessionId: r.session_id,
  studyDay: r.study_day,
  units: JSON.parse(r.units) as StoredUnit[],
  answers: JSON.parse(r.answers) as Record<number, Answers>,
  unitAt: r.unit_at,
  state: r.state,
  byline: bylineFromJson(r.author, r.written_at),
});

/** The sitting's re-teach, or undefined while none is written. */
export function reteachOf(db: StudyDb, sessionId: number): StoredReteach | undefined {
  const row = db.prepare("SELECT id, session_id, study_day, units, answers, unit_at, state, author, written_at FROM reteaches WHERE session_id = ? ORDER BY id DESC LIMIT 1").get(sessionId) as Row | undefined;
  return row === undefined ? undefined : from(row);
}

export function reteachById(db: StudyDb, id: number): StoredReteach | undefined {
  const row = db.prepare("SELECT id, session_id, study_day, units, answers, unit_at, state, author, written_at FROM reteaches WHERE id = ?").get(id) as Row | undefined;
  return row === undefined ? undefined : from(row);
}

/** What the window shows of a re-teach: its units, with the ticked concepts each covers by title. */
export function unitViews(db: StudyDb, r: StoredReteach): ReteachUnitView[] {
  const ticked = new Map((tickedRowsOf(db, r.sessionId) ?? []).map((t) => [t.noteId, t] as const));
  return r.units.map((u) => ({
    noteId: u.noteId,
    title: u.title,
    covers: u.covers.map((id): TickedConcept => ({ noteId: id, title: ticked.get(id)?.title ?? id, note: ticked.get(id)?.note ?? "" })),
    lesson: u.lesson,
    byline: r.byline,
  }));
}

/**
 * Where the user is in the re-teach and what they answered in its practice questions. An answer that does not fit its question is
 * dropped; a first try given stays, and later tries are added after it (`mergeAnswer`).
 */
export function saveReteachProgress(db: StudyDb, reteachId: number, unitAt: number, answers: unknown): boolean {
  const r = reteachById(db, reteachId);
  if (r === undefined || r.state !== "written" || !Number.isInteger(unitAt) || unitAt < 0 || unitAt >= r.units.length) return false;
  const kept: Record<number, Answers> = { ...r.answers };
  if (typeof answers === "object" && answers !== null) {
    r.units.forEach((u, i) => {
      const given = (answers as Record<string, unknown>)[String(i)];
      if (typeof given !== "object" || given === null) return;
      const unitAnswers: Answers = { ...(kept[i] ?? {}) };
      for (const q of questionsOf(u.lesson)) {
        const merged = mergeAnswer(q, unitAnswers[q.id], (given as Record<string, unknown>)[q.id]);
        if (merged !== undefined) unitAnswers[q.id] = merged;
      }
      kept[i] = unitAnswers;
    });
  }
  db.prepare("UPDATE reteaches SET unit_at = ?, answers = ? WHERE id = ?").run(unitAt, JSON.stringify(kept), reteachId);
  return true;
}

// ---- Writing it --------------------------------------------------------------------------------------------

export type ReteachResult = { ok: true; reteachId: number } | StepFailure;

/**
 * Writes the re-teach for a sitting whose conversation has ended, once, in one call, and keeps it. When the user pressed
 * "Teach me now" the assessment is written first, from what was found so far. Either step that fails for a reason
 * trying again will not fix stops here with what was done kept: the conversation is not redone (RD-40).
 */
export async function writeReteach(deps: ProbeDeps, sessionId: number, onText?: (soFar: string) => void): Promise<ReteachResult> {
  const { db } = deps;
  const clock = deps.clock ?? systemClock;
  const kept = reteachOf(db, sessionId);
  if (kept !== undefined) return { ok: true, reteachId: kept.id };

  if (assessmentOf(db, sessionId).length === 0) {
    const assessed = await writeProbeTurn(deps, sessionId, "assess", onText);
    if (!assessed.ok) return assessed;
  }
  const causes = assessmentOf(db, sessionId);
  const ctx = loadConversation(deps, sessionId, causes.map((c) => c.noteId));
  if (ctx === null || causes.length === 0) return { ok: false, message: "The conversation could not be found.", outcome: "error" };
  const reteachCtx: ReteachContext = { ...ctx, causes };
  // Whether this call gets the code tool is looked at once, before it starts (RD-60): a Practice item's own course, or every course
  // that holds one of the causes' notes.
  const code = await openCodeTool({ ...deps.call, db, clock }, ctx.practice?.subject ?? causes.map((c) => c.noteId), "reteach");
  const result = await runModelCall(
    { ...deps.call, db, clock },
    {
      job: "reteach",
      system: withCodeRules(ctx.practice === undefined ? RETEACH_SYSTEM : PRACTICE_RETEACH_SYSTEM, code),
      prompt: reteachPrompt(reteachCtx, turnsOf(db, sessionId)),
      shape: reteachShape(reteachCtx, undefined, code?.runs),
      ...(code === null ? {} : { tools: code.tools }),
    },
  );
  if (!result.ok) {
    logEvent(db, "reteach_failed", { sessionId, outcome: result.outcome, reason: result.reason }, clock);
    return { ok: false, message: describeFailure(result, "The re-teach"), outcome: result.outcome, ...(result.outage === undefined ? {} : { outage: result.outage }) };
  }
  const units: StoredUnit[] = result.value.units.map((u) => {
    const cause = causes[u.cause - 1] as StoredAssessment;
    const concept = ctx.notes.get(cause.noteId) ?? [...ctx.notes.values()][0];
    if (concept === undefined) throw new Error(`The note of ${cause.noteId} is not available.`);
    const lesson = buildLesson(u, lessonContextFor(deps.studyDir, concept, ctx.notes));
    return { noteId: cause.noteId, title: cause.title, covers: cause.covers, assessmentId: cause.id, lesson };
  });
  const at = clock();
  const saved = db
    .prepare("INSERT INTO reteaches (session_id, study_day, written_at, call_id, author, units, state, mode) VALUES (?, ?, ?, ?, ?, ?, 'written', (SELECT mode FROM review_sessions WHERE id = ?))")
    .run(sessionId, studyDayOf(at), timestamp(at), result.callId, JSON.stringify(result.author), JSON.stringify(units), sessionId);
  const reteachId = Number(saved.lastInsertRowid);
  logEvent(db, "reteach_written", { sessionId, reteachId, units: units.length, callId: result.callId }, clock);
  return { ok: true, reteachId };
}

/**
 * Finish at the end of the re-teach (RD-40): it is kept as finished, and every open difficulty of the ticked concepts its
 * units cover is closed (RD-42). Returns the sitting it belonged to and how many units it had; null when it was not open.
 */
export function finishReteach(db: StudyDb, reteachId: number, clock: Clock = systemClock): { sessionId: number; units: number } | null {
  const r = reteachById(db, reteachId);
  if (r === undefined || r.state !== "written") return null;
  const at = clock();
  const covered = [...new Set(r.units.flatMap((u) => u.covers))];
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE reteaches SET state = 'finished', finished_at = ?, finished_study_day = ? WHERE id = ?").run(timestamp(at), studyDayOf(at), reteachId);
    for (const noteId of covered) {
      closeRows(db, openDifficulties(db, noteId).map((d) => d.answerId), "reteach", r.sessionId, clock);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  logEvent(db, "reteach_finished", { sessionId: r.sessionId, reteachId, units: r.units.length, covered: covered.length }, clock);
  return { sessionId: r.sessionId, units: r.units.length };
}

