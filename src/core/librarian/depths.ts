// How deep a course's ideas go, after the course has had its yes. What the user wants from a course decides its depths, and they may change
// those words at any time. The planner then goes over the depths again, the app lists the ones that would change, and the user takes the ones
// they want: nothing changes by itself.
//
// `changeDepths` is the one place a depth changes after the yes. A concept's row is all it writes, because everything that follows a depth
// reads it there when it needs it:
//   - Review asks an idea at the depth it has now, and never deeper than it was taught (review/freshness.ts, teach/taught.ts).
//   - Learn writes a prepared lesson again when it is not at the depth any more, and gives a Deeper lesson for an idea that was taught less
//     deep than it now goes (teach/lessons.ts).
//   - Practice practises a skill for a course only while the course takes the idea to Apply. One that is lowered rests, with everything done
//     on it (the view practice_placements). An idea newly at Apply gets a skill (`onDepthsChanged` in the Librarian).
import * as z from "zod/v4";
import { DEPTHS, type Depth, type DepthChange, type DepthReviewView } from "../../shared/courses.ts";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { deepestTaught } from "../teach/taught.ts";
import { GOALS_RULE, planCheckRule } from "./concept-rules.ts";
import { isDeeper } from "./lenses.ts";
import { CHOSEN_DEPTH_REASON } from "./plan.ts";
import { courseSections } from "./sections.ts";
import { wantsLines } from "./sifting.ts";
import { conceptRows, type ConceptRow } from "./state.ts";

export interface NewDepth {
  depth: Depth;
  reason: string;
}

/** Gives concepts of an approved course the depths named, with the reason for each. Returns the keys whose depth changed. */
export function changeDepths(db: StudyDb, subject: string, depths: ReadonlyMap<string, NewDepth>, clock: Clock = systemClock): string[] {
  const rows = conceptRows(db, subject).filter((r) => r.status !== "dropped");
  const write = db.prepare("UPDATE plan_concepts SET depth = ?, depth_reason = ?, entry = ?, updated_at = ? WHERE subject_code = ? AND key = ?");
  const now = timestamp(clock());
  const changed: { key: string; from: Depth; to: Depth }[] = [];
  db.exec("SAVEPOINT change_depths");
  try {
    for (const row of rows) {
      const given = depths.get(row.key);
      if (given === undefined || (given.depth === row.depth && given.reason === row.depthReason)) continue;
      write.run(given.depth, given.reason, JSON.stringify({ ...row.entry, depth: given.depth, depthReason: given.reason }), now, subject, row.key);
      if (given.depth !== row.depth) changed.push({ key: row.key, from: row.depth, to: given.depth });
    }
    db.exec("RELEASE change_depths");
  } catch (e) {
    db.exec("ROLLBACK TO change_depths");
    db.exec("RELEASE change_depths");
    throw e;
  }
  if (changed.length > 0) logEvent(db, "course_depths_changed", { subject, changes: changed }, clock);
  return changed.map((c) => c.key);
}

// ---- The course's depths gone over again: what is kept of it -------------------------------------------------------------

export type DepthReviewStatus = "queued" | "running" | "ready" | "failed";

export interface DepthReviewRow {
  subject: string;
  status: DepthReviewStatus;
  reading: string | null;
  depths: Record<string, NewDepth>;
  note: string | null;
}

interface RawReview {
  subject_code: string;
  status: DepthReviewStatus;
  reading: string | null;
  depths: string | null;
  note: string | null;
}

const reviewFromRaw = (r: RawReview): DepthReviewRow => ({
  subject: r.subject_code,
  status: r.status,
  reading: r.reading,
  depths: r.depths === null ? {} : (JSON.parse(r.depths) as Record<string, NewDepth>),
  note: r.note,
});

export function depthReviews(db: StudyDb): DepthReviewRow[] {
  return (db.prepare("SELECT * FROM depth_reviews ORDER BY requested_at").all() as unknown as RawReview[]).map(reviewFromRaw);
}

export function depthReview(db: StudyDb, subject: string): DepthReviewRow | null {
  const raw = db.prepare("SELECT * FROM depth_reviews WHERE subject_code = ?").get(subject) as RawReview | undefined;
  return raw === undefined ? null : reviewFromRaw(raw);
}

/** Asks for a course's depths to be gone over. An earlier list, or one that failed, is replaced. */
export function askDepthReview(db: StudyDb, subject: string, now: Date): void {
  db.prepare(
    `INSERT INTO depth_reviews (subject_code, status, requested_at) VALUES (?, 'queued', ?)
     ON CONFLICT (subject_code) DO UPDATE SET status = 'queued', reading = NULL, depths = NULL, note = NULL, call_id = NULL, requested_at = excluded.requested_at, finished_at = NULL`,
  ).run(subject, timestamp(now));
}

export function setDepthReview(
  db: StudyDb,
  subject: string,
  patch: { status: "running" } | { status: "failed"; note: string; finishedAt: Date } | { status: "ready"; answer: DepthAnswer; callId: number; finishedAt: Date },
): void {
  if (patch.status === "running") return void db.prepare("UPDATE depth_reviews SET status = 'running', note = NULL WHERE subject_code = ?").run(subject);
  if (patch.status === "failed") return void db.prepare("UPDATE depth_reviews SET status = 'failed', note = ?, finished_at = ? WHERE subject_code = ?").run(patch.note, timestamp(patch.finishedAt), subject);
  const depths = Object.fromEntries(patch.answer.depths.map((d): [string, NewDepth] => [d.key, { depth: d.depth, reason: d.reason }]));
  db.prepare("UPDATE depth_reviews SET status = 'ready', reading = ?, depths = ?, call_id = ?, finished_at = ? WHERE subject_code = ?").run(patch.answer.reading, JSON.stringify(depths), patch.callId, timestamp(patch.finishedAt), subject);
}

export function forgetDepthReview(db: StudyDb, subject: string): void {
  db.prepare("DELETE FROM depth_reviews WHERE subject_code = ?").run(subject);
}

/**
 * Settles a course's list: the depths the user took change, and the others stay. A depth the planner would keep takes its new reason, because
 * the old one may speak of words the user has changed since. One the user left as it is, while taking others, is their own choice from now
 * on. With nothing taken the course stays exactly as it was. Returns the concepts whose depth changed.
 */
export function settleDepthReview(db: StudyDb, subject: string, taken: ReadonlySet<string>, clock: Clock = systemClock): string[] {
  const review = depthReview(db, subject);
  if (review === null || review.status !== "ready") return [];
  const depths = new Map<string, NewDepth>();
  if (taken.size > 0) {
    for (const row of conceptRows(db, subject)) {
      const given = review.depths[row.key];
      if (given === undefined) continue;
      if (given.depth === row.depth) {
        if (row.depthReason !== CHOSEN_DEPTH_REASON) depths.set(row.key, given);
      } else depths.set(row.key, taken.has(row.key) ? given : { depth: row.depth, reason: CHOSEN_DEPTH_REASON });
    }
  }
  const changed = changeDepths(db, subject, depths, clock);
  forgetDepthReview(db, subject);
  return changed;
}

/** A course's concepts that are still part of it, section by section in teaching order. */
function sectionRows(db: StudyDb, subject: string): DepthInput["sections"] {
  const rows = new Map(conceptRows(db, subject).map((r) => [r.key, r]));
  return courseSections(db, subject).map((s) => ({ title: s.title, chapter: s.chapter, concepts: s.concepts.flatMap((c) => rows.get(c.key) ?? []) }));
}

/** The list as the course's page shows it: the depths that would change, section by section, against the depths the course has now. */
export function depthReviewView(db: StudyDb, subject: string, waits: string | null): DepthReviewView | null {
  const review = depthReview(db, subject);
  if (review === null) return null;
  if (review.status !== "ready") {
    return { stage: review.status === "queued" ? "waiting" : review.status, note: review.status === "queued" ? waits : review.note, reading: null, sections: [] };
  }
  const reasons = review.depths;
  const practised = new Set(
    (db.prepare("SELECT DISTINCT h.key FROM practice_placements h JOIN practice_attempts a ON a.entry_id = h.entry_id WHERE h.subject_code = ? AND h.active").all(subject) as { key: string }[]).map((r) => r.key),
  );
  const taught = deepestTaught(db);
  const sections = sectionRows(db, subject).flatMap((s) => {
    const changes = s.concepts.flatMap((c): DepthChange[] => {
      const to = reasons[c.key];
      return to === undefined || to.depth === c.depth ? [] : [{ key: c.key, noteId: c.noteId, title: c.title, from: c.depth, to: to.depth, reason: to.reason, idea: c.entry.idea, deeperLesson: isDeeper(to.depth, taught.get(c.noteId)?.depth ?? to.depth), practised: to.depth !== "Apply" && practised.has(c.key) }];
    });
    return changes.length === 0 ? [] : [{ title: s.title, changes }];
  });
  return { stage: sections.length === 0 ? "nothing" : "ready", note: null, reading: review.reading, sections };
}

// ---- The call ------------------------------------------------------------------------------------------------------------

const SYSTEM = `You are the course planner of a personal study app. A course's plan is finished: its concepts are right, they are in their order, and they stay as they are. The learner has changed what they want from the course. You go over how deep each concept goes, for this learner.

${GOALS_RULE}

The depths the course has now:
- They were chosen from what the learner wanted before. Judge each concept from their words as they are now. The app shows the learner every depth that differs from the one it has, with your reason, and they decide.
- A depth that still fits stays. When the words leave a concept where it is, or do not speak of it, keep its depth: a change says that their words now ask for something else of this idea.
- A depth marked as the learner's own choice stays, unless their words plainly ask for another.

Before you give the depths, look them over once more:
${planCheckRule({ files: false, web: false }).split("\n").at(-1) as string}

Write to the learner in plain, everyday words, as "you".`;

export interface DepthInput {
  learner: Pick<LearnerContext, "aboutMe">;
  subject: LearnerSubject;
  sections: readonly { title: string; chapter: string | null; concepts: readonly ConceptRow[] }[];
}

export function depthInput(db: StudyDb, learner: LearnerContext, subject: LearnerSubject): DepthInput {
  return { learner, subject, sections: sectionRows(db, subject.code) };
}

export function depthPrompt({ learner, subject, sections }: DepthInput): string {
  const about = learner.aboutMe.trim();
  const lines = [
    `Go over the depths of the ${subject.name} course.`,
    "",
    "The learner, in their own words (About me):",
    about === "" ? "(They wrote nothing; assume an adult who is new to this subject.)" : about,
    "",
    ...wantsLines(subject),
    "",
    `The course has ${sections.reduce((n, s) => n + s.concepts.length, 0)} concepts. Each has the depth it goes to now in brackets, and after it what its passages in the material hold.`,
  ];
  for (const s of sections) {
    lines.push("", `## ${s.chapter === null ? "" : `${s.chapter}: `}${s.title}`);
    for (const c of s.concepts) {
      const own = c.depthReason === CHOSEN_DEPTH_REASON ? ", the learner's own choice" : "";
      const passages = (c.entry.passages ?? []).map((p) => p.about).join("; ");
      lines.push(`- ${c.key} (${c.depth}${own}): ${c.title}. ${c.entry.idea}${passages === "" ? "" : ` [${passages}]`}`);
    }
  }
  return lines.join("\n");
}

const depthSchema = z.object({
  reading: prose.min(20).describe("How you read what the learner wants now and what that means for the depths, in a few sentences to them. They can leave any of your changes out. For another change they write it in their words, so where those can be read in two ways, say what to write for the other one."),
  depths: z
    .array(
      z.object({
        key: z.string(),
        depth: z.enum(DEPTHS).describe("Reference is only for a concept that has it now."),
        reason: prose.min(8).describe("Why this depth, in one sentence: what the learner wants to do with the idea, from their words and what they already know."),
      }),
    )
    .describe("Every concept of the course, also the ones that keep their depth."),
});
export type DepthAnswer = z.infer<typeof depthSchema>;

/** What is wrong with an answer: each concept has exactly one depth, and only an idea that is looked up now may stay so. */
export function depthProblems(answer: DepthAnswer, sections: DepthInput["sections"]): string[] {
  const now = new Map(sections.flatMap((s) => s.concepts.map((c) => [c.key, c.depth] as const)));
  const given = new Map<string, number>();
  for (const d of answer.depths) given.set(d.key, (given.get(d.key) ?? 0) + 1);
  return [
    ...[...now.keys()].filter((k) => !given.has(k)).map((k) => `depths: "${k}" has none.`),
    ...[...given].filter(([k]) => !now.has(k)).map(([k]) => `depths: "${k}" is no concept of this course.`),
    ...[...given].filter(([k, n]) => n > 1 && now.has(k)).map(([k]) => `depths: "${k}" is given more than once.`),
    ...answer.depths.filter((d) => d.depth === "Reference" && now.has(d.key) && now.get(d.key) !== "Reference").map((d) => `depths: "${d.key}" is not at Reference now, so give it Recognize, Understand or Apply.`),
  ];
}

export function runDepthReview(deps: CallDeps, input: DepthInput): Promise<CallResult<DepthAnswer>> {
  return runModelCall(deps, {
    job: "course_planner",
    system: SYSTEM,
    prompt: depthPrompt(input),
    shape: defineShape({
      name: "give_depths",
      description: "Give the depth of every concept of the course.",
      schema: depthSchema,
      extraChecks: (answer) => depthProblems(answer, input.sections),
    }),
  });
}
