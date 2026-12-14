// The app's first choice of how a new course is practised (the user, 2026-12-14): before the course's yes, one call reads the course
// plan and ticks or unticks the four ways to practise on the Practice tab of the plan's yes page, and adds the practice sites it is
// sure fit the course to the tab's links. The tab shows the result as the settings themselves, with no words about who chose them;
// the user changes what they like before the yes.
//
// The call is Practice planning's (job practice_planner): deciding how a course is practised, and which sites it uses, is that
// job's task (jobs.ts). It runs once for a course, when the course's plan is first shown for its yes, and only while the user has
// changed none of the course's Practice settings. A change the user makes while it runs wins: the answer is then left unused.
// A call that fails leaves the settings as they were (every way ticked) and is not made again by itself.
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { LearnerContext, LearnerSubject } from "../learner.ts";
import { goalLines, goalsForCourse } from "../librarian/sifting.ts";
import { studyDayOf } from "../study-day.ts";
import { kindOf } from "../../shared/first-run.ts";
import type { CoursePlan } from "../../shared/courses.ts";
import { getSettings, normalizeUrl, sourcesOf, touchSettings, type PracticeSettings } from "./store.ts";

export const SUGGEST_SYSTEM = `You help a learner set up how they practise one course of a personal study app, before they confirm the course. Practice gives the learner problems that get harder, for each concept the course plans at Apply depth. The app offers four ways of working, and the learner ticks the ones the course should use:
- outsideSites: the learner works problems on a practice site (such as a site of coding problems with its own judge) and then tells the app how it went.
- codeBox: the learner writes code in the app, and the app runs it against tests. Only for a course whose skills are practised by writing programs.
- paper: the learner works on paper or a whiteboard and adds a photo of the work. For work done by hand: calculations, derivations, proofs, diagrams, sketches.
- microphone: the learner speaks an answer instead of typing it. For explaining ideas aloud, talking through a design, speaking a language.

Tick a way (true) when some of the course's Apply concepts would be practised well that way. Leave it unticked (false) when the course would not use it, so the learner is not offered work that does not fit. The learner can change every tick, and a later planner uses only the ways that are ticked. When the learner's own words say how they want to practise, follow them.

links: practice sites and problem collections for the later planner to use. Give a link only when you are highly confident of its exact address, and the site is a well-known, widely used place to practise exactly this course's skills (for example, a site of coding interview problems for a course that prepares coding interviews). Give the site's home page, or its page that lists the problems. Give no link you are unsure of: the later planner searches the web for sites itself. A general site that only touches the course is not a link to give. Each link has a line for the planner: what to use it for, in a few plain words (it may be empty).

Give your answer by calling the output tool.`;

export interface SuggestInput {
  learner: LearnerContext;
  subject: LearnerSubject;
  plan: CoursePlan;
  /** The learner's own words on how they want to practise this course; empty when they wrote none. */
  words: string;
}

const KIND_WORDS = { taught: "The app planned it from the web.", course: "It is made from the learner's own pages.", class: "The learner takes it in a class." } as const;

export function suggestPrompt(input: SuggestInput): string {
  const { learner, subject, plan } = input;
  const lines: string[] = [];
  lines.push(`Choose how the learner's course "${subject.name}" is practised. ${KIND_WORDS[kindOf(subject)]}`, "");
  lines.push("The learner, in their own words (About me):");
  lines.push(learner.aboutMe.trim() === "" ? "(They wrote nothing.)" : learner.aboutMe.trim());
  lines.push("", ...goalLines(goalsForCourse(learner.goals, subject.code), studyDayOf(new Date())), "");
  lines.push("How the learner wants to practise this course (their words):");
  lines.push(input.words.trim() === "" ? "(They wrote nothing.)" : input.words.trim(), "");
  lines.push(`What the course covers: ${plan.summary}`, "");
  lines.push("The course plan's sections and concepts, in teaching order. Practice is made of the concepts marked APPLY:");
  for (const section of plan.sections) {
    lines.push(`Section: ${section.title}`);
    for (const c of section.concepts) lines.push(c.depth === "Apply" ? `- ${c.title} [APPLY] ${c.idea}` : `- ${c.title} [${c.depth}]`);
  }
  return lines.join("\n");
}

const linkSchema = z.object({
  url: z.string().describe("The site's address, starting with https://."),
  line: z.string().describe("What the planner should use the site for, in a few plain words; may be empty."),
});

export const suggestSchema = z.object({
  outsideSites: z.boolean(),
  codeBox: z.boolean(),
  paper: z.boolean(),
  microphone: z.boolean(),
  links: z.array(linkSchema).describe("Only sites you are highly confident of; none when unsure."),
});

export type Suggestion = z.infer<typeof suggestSchema>;

/** Everything wrong with an answer, one plain sentence each. */
export function suggestProblems(answer: Suggestion): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  answer.links.forEach((l, i) => {
    const url = normalizeUrl(l.url);
    if (url === null || !/^https?:\/\//i.test(l.url.trim())) problems.push(`links.${i}: "${l.url}" is not a web address that starts with https://.`);
    else if (seen.has(url)) problems.push(`links.${i}: "${l.url}" is given twice.`);
    else seen.add(url);
  });
  return problems;
}

export async function runSuggest(call: CallDeps, input: SuggestInput): Promise<CallResult<Suggestion>> {
  const result = await runModelCall(call, {
    job: "practice_planner",
    system: SUGGEST_SYSTEM,
    prompt: suggestPrompt(input),
    shape: defineShape({ name: "give_practice_setup", description: "Give which ways the course is practised and the links you are sure of.", schema: suggestSchema, extraChecks: suggestProblems }),
  });
  return result as CallResult<Suggestion>;
}

// ---- The study record (migration 50) -------------------------------------------------------------------------------

export type SuggestStatus = "working" | "done" | "failed";

export function suggestStatus(db: StudyDb, subject: string): SuggestStatus | null {
  const row = db.prepare("SELECT status FROM practice_suggestions WHERE subject_code = ?").get(subject) as { status: SuggestStatus } | undefined;
  return row?.status ?? null;
}

export function startSuggestion(db: StudyDb, subject: string, clock: Clock = systemClock): string {
  const at = timestamp(clock());
  db.prepare("INSERT OR REPLACE INTO practice_suggestions (subject_code, status, call_id, answer, started_at, done_at) VALUES (?, 'working', NULL, NULL, ?, NULL)").run(subject, at);
  return at;
}

export function endSuggestion(db: StudyDb, subject: string, status: "done" | "failed", answer: Suggestion | null, callId: number | null, clock: Clock = systemClock): void {
  db.prepare("UPDATE practice_suggestions SET status = ?, call_id = ?, answer = ?, done_at = ? WHERE subject_code = ?").run(status, callId, answer === null ? null : JSON.stringify(answer), timestamp(clock()), subject);
}

/** At the app's start: a call that was running when the app closed is forgotten, so the next showing of the plan makes it again. */
export function forgetUnfinishedSuggestions(db: StudyDb): void {
  db.prepare("DELETE FROM practice_suggestions WHERE status = 'working'").run();
}

/** Whether the user has changed none of the course's Practice settings since `since` (ever, when null). */
export function untouchedSince(settings: PracticeSettings, since: string | null): boolean {
  return settings.updatedAt === null || (since !== null && settings.updatedAt < since);
}

/**
 * Writes the answer into the course's Practice settings, as the settings the user then sees: the four ways, and each link the course
 * does not have yet. Nothing is written when the user changed a setting after the call started. True when it was written.
 */
export function applySuggestion(db: StudyDb, subject: string, answer: Suggestion, startedAt: string, clock: Clock = systemClock): boolean {
  if (!untouchedSince(getSettings(db, subject), startedAt)) return false;
  const now = timestamp(clock());
  db.prepare("INSERT OR IGNORE INTO practice_settings (subject_code, updated_at) VALUES (?, ?)").run(subject, now);
  db.prepare("UPDATE practice_settings SET outside_sites = ?, code_box = ?, paper = ?, microphone = ? WHERE subject_code = ?").run(answer.outsideSites ? 1 : 0, answer.codeBox ? 1 : 0, answer.paper ? 1 : 0, answer.microphone ? 1 : 0, subject);
  const have = new Set(sourcesOf(db, subject).flatMap((s) => normalizeUrl(s.url) ?? []));
  const added: string[] = [];
  for (const l of answer.links) {
    const url = normalizeUrl(l.url);
    if (url === null || have.has(url)) continue;
    have.add(url);
    db.prepare("INSERT INTO practice_sources (subject_code, origin, kind, url, line, added_at) VALUES (?, 'user', 'link', ?, ?, ?)").run(subject, l.url.trim(), l.line.trim(), now);
    added.push(l.url.trim());
  }
  touchSettings(db, subject, clock);
  logEvent(db, "practice_setup_suggested", { subject, outsideSites: answer.outsideSites, codeBox: answer.codeBox, paper: answer.paper, microphone: answer.microphone, links: added }, clock);
  return true;
}
