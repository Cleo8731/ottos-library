// The default model and effort for each job, in one table (R12). A call names its job; the
// call layer reads the user's own choice for the job from the study record (settings.ts)
// and falls back to this table, so changing a default is a one-line edit.
//
// A call that does a kind of task no job covers gets a job of its own, with its own line in Settings (the user, 2026-12-10:
// "Any new model calls that are separate types of tasks from existing ones deserve a new setting (for which model is picked for
// it)"). It never borrows another job's setting. A second call of the same kind of task shares its job: a refine is course
// planning, a trimmed note is note writing, a contested verdict is judging.
import { PROVIDER_LABEL, type JobGroupId, type JobLimit, type ProviderName } from "../../shared/settings.ts";
import { claudeFamilyOf, effortOn, KNOWN_BY_PROVIDER, latestModel, type Effort, type ModelChoice } from "./models.ts";

export interface JobSetting {
  /** The model id the call runs on. */
  model: string;
  effort: Effort;
  /** How long one call may run before it is stopped; the call layer's default when absent. */
  timeoutMs?: number;
}

/** A job's own default: its Claude model, and the Claude family other providers' stand-ins are taken from when it is not that model's. */
interface JobDefault extends JobSetting {
  elsewhere?: string;
}

// A time limit is a guard against a call that never ends, not a limit on what the user gets. Each
// sits above the largest real case, written beside it. When one is hit, the call fails with
// outcome "timeout" and its last answer stays in the model_calls table; the app shows the failure
// and never starts a plan again by itself (the Librarian, librarian.ts).
export const JOBS = {
  // Course planning. Opus 5.6 made the better plan than Fable 5.2 for each of three courses, both at extra-high effort
  // (docs/reviews/model-comparison, 2026-12-21); `defaultSetting` takes the newest Opus the sign-in offers. Other providers were not in
  // that test: there the job keeps the largest family.
  // Three hours (the user, 2026-12-22): the longest plan call measured took 52 minutes at extra-high effort
  // (2026-12-22), and a refine rewrites the whole plan.
  course_planner: { model: "claude-opus-5-5", effort: "high", timeoutMs: 10_800_000, elsewhere: "fable" },
  // Sorting a course's files (materials/sort.ts): says what each file is and what the app may use it for. On three real courses Opus 5.6
  // at extra-high effort read further into the files than Opus 5.5 at high effort: it found the problems in two exams that begin with
  // their marks, which the other missed every time (docs/reviews/sorting-step, 2026-12-24). The longest of 14 sorts took 4 minutes, for
  // 71 files (2026-12-23), far below the guard of two hours.
  file_sorter: { model: "claude-opus-5-5", effort: "xhigh", timeoutMs: 7_200_000, elsewhere: "fable" },
  // Reading a course's timetable (timetable/read.ts): its topics and exams, from its files of course facts. It
  // keeps the model, effort and two-hour guard of the course planner's setting, which it ran on before; no read has been timed with a real model yet.
  timetable_reader: { model: "claude-fable-5-2", effort: "high", timeoutMs: 7_200_000 },
  // Practice planning (PD-32): the Practice planner's step 1 (a course's sites, problem bank, recipes and capstones), its refines,
  // and the first choice of a course's ways to practise (suggest.ts), on the course planner's model because it is the same kind of
  // work (R12); Opus 5.6 made the better Practice plan than Fable 5.2 too (2026-12-21). Two hours: the
  // longest of seven step 1 runs took 14 minutes at extra-high effort (2026-12-21).
  practice_planner: { model: "claude-opus-5-5", effort: "high", timeoutMs: 7_200_000, elsewhere: "fable" },
  // Ladder planning (PD-44): step 2, one section's ladders. A kind of task of its own (the user, 2026-12-16): it decides how each
  // skill grows harder, rung by rung, where step 1 decides how a course is practised. Its two-hour guard is step 1's; one section's
  // ladders took about 6 minutes (2026-12-21). Opus and Fable were not compared for it, so it keeps the model it began with.
  practice_ladder_planner: { model: "claude-fable-5-2", effort: "high", timeoutMs: 7_200_000 },
  // Reading a file's problems into the problem bank (PD-13, PD-14; practice/file-reader.ts), one call for each file or part of a
  // long file. It ran on the Practice planner's setting before it had its own, so it keeps that model, effort and time limit; no
  // file has been read by a real model yet.
  problem_reader: { model: "claude-fable-5-2", effort: "high", timeoutMs: 7_200_000 },
  // Practice item writing (PD-17, PD-32): the next problem of an entry's ladder, with its key and key points. Opus 5.5 at high effort
  // (the user's rule on the app's models). It uses the call layer's default time limit: no item has been written by a real model yet.
  practice_writer: { model: "claude-opus-5-5", effort: "high" },
  // Making a set of parts for drawn answers (core/parts/make.ts): makes the parts of a kind of drawing a problem names (circuit symbols,
  // a chess board and pieces) when the app has none of that kind, then looks at a sheet of them once and may mend it. A kind of task of
  // its own (the user's rule of 2026-12-10). Opus 5.5 at high effort, the item writer's and the figure writer's default (the user's rule
  // on the app's models). Twenty minutes, a guard well above the longest call measured: 216 s for 33 circuit symbols made twice, their
  // parts compiled inside the call; the look that added six more took 80 s (2026-12-18).
  parts_maker: { model: "claude-opus-5-5", effort: "high", timeoutMs: 1_200_000 },
  // Practice hints (PD-24, PD-32): the live hint after "Where are you stuck?" and the first nudge of a pasted problem. Opus 5.5 at high
  // effort; the call layer's default time limit (no hint has been written by a real model yet). It follows the user's press and runs
  // past the usage stop (PD-33).
  practice_hints: { model: "claude-opus-5-5", effort: "high" },
  // Practice judging (PD-5, PD-25, PD-32): reads the user's work beside the key points and scores it; for a pasted problem it also writes
  // the reference. Opus 5.5 at high effort, the call layer's default time limit, past the usage stop (PD-33).
  practice_judge: { model: "claude-opus-5-5", effort: "high" },
  // The practice scheduler (M29.7): orders a schedule's skills and capstones and sets the rung each should reach at each level. Opus 5.5 at
  // high effort (the user, 2026-12-06). The call layer's default time limit: no schedule has been made by a real
  // model yet.
  practice_scheduler: { model: "claude-opus-5-5", effort: "high" },
  // Lesson writing. Half an hour: the longest of 101 lessons took 11.5 minutes at extra-high effort (2026-12-21).
  teacher: { model: "claude-opus-5-5", effort: "high", timeoutMs: 1_800_000 },
  // Note writing. Half an hour: the longest of 334 notes took 7.2 minutes at extra-high effort (2026-12-21).
  note_writer: { model: "claude-opus-5-5", effort: "high", timeoutMs: 1_800_000 },
  // The formula pass (librarian/formula-pass.ts): rewrites the maths of a note written before notes had formulas, one call for
  // each note. Twelve minutes: it ran on the note writer's setting before it had its own, and the longest of four took under a minute
  // (2026-12-21).
  formula_writer: { model: "claude-opus-5-5", effort: "high", timeoutMs: 720_000 },
  // Figure drawing (figures/draw.ts): draws one figure in TikZ for a note that asks for it, then looks at its own picture once
  // and may mend it. Opus 5.5 at high effort (the user, 2026-12-13). Four models each drew ten kinds of figure (2026-12-12): Opus
  // 5.5 and Fable 5.2 each drew three of the best, and Opus's one figure that could mislead a learner (labels beside the wrong
  // marks) became a line of the figure writer's instructions. An hour for one call: the longest of 635 drawings took 18 minutes at
  // extra-high effort (2026-12-21), and an answer that does not compile is written once more inside the call.
  figure_writer: { model: "claude-opus-5-5", effort: "high", timeoutMs: 3_600_000 },
  // Research helpers of the course planner (R12). No call runs them yet, because the planner
  // searches the web itself, so Settings does not list them.
  research_subagent: { model: "claude-sonnet-5-5", effort: "high" },
  // Reads the pages of a scanned PDF, writes their text out and says which pages to show as printed (M39.1); a few pages
  // per call. Sonnet 5.5, so that every job starts on Claude (the user, 2026-12-10). Its 15 minutes have no real case
  // measured yet (one call of four pages took 18 s, 2026-12-14).
  pdf_reader: { model: "claude-sonnet-5-5", effort: "high", timeoutMs: 900_000 },
  // Names the languages and libraries a subject's questions and lessons could be checked with (RD-61, RD-64). It searches the web
  // and picks tools only. It uses the call layer's default time limit: no finder call has been measured yet.
  tool_finder: { model: "claude-opus-5-5", effort: "high" },
  // Review's three jobs (RD-47). Each starts on Opus 5.5 at high effort. The question writer's model was chosen by
  // the model test's round 1 (the user's choice after it, 2026-11-29);
  // the other two by the user's decision (design decisions row 57). They use the call layer's default time limit.
  review_writer: { model: "claude-opus-5-5", effort: "high" },
  probe: { model: "claude-opus-5-5", effort: "high" },
  reteach: { model: "claude-opus-5-5", effort: "high" },
  // Describe it (PD-41, P-18, PD-32): reads what a test covers against a course plan and ticks sections and concepts, for the user to check.
  // Haiku 5.5 at high effort by default (the user, 2026-12-11); a short read of a few
  // lines or one topic sheet against a plan, whose ticks the user checks before saving, and code checks every tick against the plan.
  // The call layer's default time limit: no Describe it has been timed with a real model yet.
  goal_scope: { model: "claude-haiku-5-5", effort: "high" },
  // Only the opt-in smoke script (npm run smoke:claude) uses this one: a tiny, cheap call.
  smoke_test: { model: "claude-haiku-5-5", effort: "low" },
} as const satisfies Record<string, JobDefault>;

export type JobName = keyof typeof JOBS;

/** The jobs the user can choose a model for in Settings, in the order the screen lists them (a group's jobs are together). */
export const SETTINGS_JOBS = [
  "course_planner",
  "file_sorter",
  "timetable_reader",
  "note_writer",
  "figure_writer",
  "formula_writer",
  "pdf_reader",
  "tool_finder",
  "teacher",
  "review_writer",
  "probe",
  "reteach",
  "goal_scope",
  "practice_planner",
  "practice_ladder_planner",
  "problem_reader",
  "practice_writer",
  "parts_maker",
  "practice_hints",
  "practice_judge",
  "practice_scheduler",
] as const satisfies readonly JobName[];
export type SettingsJob = (typeof SETTINGS_JOBS)[number];

/** The header each Settings job sits under (RD-47): Library's jobs, Learn's, and Review's. */
const JOB_GROUP: Record<SettingsJob, JobGroupId> = {
  course_planner: "library",
  file_sorter: "library",
  timetable_reader: "library",
  note_writer: "library",
  figure_writer: "library",
  formula_writer: "library",
  pdf_reader: "library",
  tool_finder: "library",
  teacher: "learn",
  review_writer: "review",
  probe: "review",
  reteach: "review",
  goal_scope: "review",
  practice_planner: "practice",
  practice_ladder_planner: "practice",
  problem_reader: "practice",
  practice_writer: "practice",
  parts_maker: "practice",
  practice_hints: "practice",
  practice_judge: "practice",
  practice_scheduler: "practice",
};

/** How Settings names a job to the user: a plain name and one line on what it does. */
export const JOB_INFO: Record<SettingsJob, { label: string; blurb: string }> = {
  course_planner: { label: "Course planning", blurb: "Plans a course: its concepts, their order and the pages each is written from." },
  file_sorter: { label: "File sorting", blurb: "Says what each file you gave a course is, and what the app may use it for. You can correct any file on the course's Materials page." },
  timetable_reader: { label: "Timetable reading", blurb: "Reads a course's topics and exams, with their days, from its syllabus or class schedule." },
  note_writer: { label: "Note writing", blurb: "Writes each note of the Library from saved sources." },
  figure_writer: { label: "Figure drawing", blurb: "Draws each figure a note's writer asks for, then looks at its own drawing once and mends it where it is wrong." },
  formula_writer: { label: "Formula rewriting", blurb: "Rewrites the maths of older notes, written as plain text, as formulas the reader draws. It runs only after you say yes on the Library's card." },
  teacher: { label: "Lesson writing", blurb: "Writes the lesson and its questions for a new concept." },
  pdf_reader: { label: "Scanned page reading", blurb: "Writes out the text of scanned pages and describes their figures. A page with a figure, maths, a table or handwriting is also shown as printed to whoever reads it later." },
  tool_finder: { label: "Tool finder", blurb: "Names the languages and libraries a course's questions and lessons could be checked with by running code." },
  review_writer: { label: "Review question writing", blurb: "Writes each concept's next Review question and its feedback." },
  probe: { label: "Probing conversation", blurb: "Talks with you about the Review answers you marked unclear, to find what went wrong." },
  reteach: { label: "Re-teaching", blurb: "Writes the short re-teach after a conversation, one unit for each cause found." },
  goal_scope: { label: "What a schedule covers", blurb: "Reads what a test or interview covers (your words or a topic sheet) against a course and ticks its skills. You check the ticks before the schedule is planned." },
  practice_planner: { label: "Practice planning", blurb: "Plans how a course is practised: the sites and problems to use, how each skill is practised and how your work is checked, and the capstones." },
  practice_ladder_planner: { label: "Ladder planning", blurb: "Plans each skill's ladder of problems, from the plainest to the hardest, one section at a time, and the rung you start on." },
  problem_reader: { label: "Reading problems from files", blurb: "Reads the problems of a file you gave a course, and their solutions when the file has them, word for word into the course's problem bank." },
  practice_writer: { label: "Practice item writing", blurb: "Writes the next problem of each skill's ladder, with its answer key and key points." },
  parts_maker: { label: "Parts for drawings", blurb: "Makes the parts a drawn answer is built from (circuit symbols, a chess board and its pieces) when a problem needs a kind the app does not have yet, then looks at them once and mends them." },
  practice_hints: { label: "Practice hints", blurb: "Gives a hint aimed at where you are stuck, and the first nudge for a problem you pasted." },
  practice_judge: { label: "Practice judging", blurb: "Reads your work beside the key points and scores it; for a problem you pasted, it also writes the reference solution." },
  practice_scheduler: { label: "Practice schedules", blurb: "Plans your practice for an exam, an interview or another day: the order of its skills and capstones, and the rung each should reach at each level of preparation." },
};

/** The group a Settings job sits under. */
export function groupOfJob(job: SettingsJob): JobGroupId {
  return JOB_GROUP[job];
}

/**
 * The family of each provider's models that stands in for each of Claude's families (the user, 2026-12-10). Claude's own
 * family stands in for itself.
 */
const FAMILY_ON: Record<ProviderName, Record<string, string>> = {
  claude: { fable: "fable", opus: "opus", sonnet: "sonnet", haiku: "haiku" },
  codex: { fable: "astra", opus: "sol", sonnet: "terra", haiku: "terra" },
  gemini: { fable: "neon", opus: "neon", sonnet: "hydrogen", haiku: "hydrogen" },
};

/**
 * The model and effort a job runs on when the user has chosen none for it. Every job's own default is a Claude model (the
 * table above). The job runs on the newest model of the matching family that the provider offers (the user, 2026-12-11):
 * `offered` is what the provider's sign-in offers as it last said (offered.ts), and the app's own list for it until it has
 * said. So a newer model of the family becomes the default once the sign-in offers it. With another default provider the
 * family is that provider's stand-in for the Claude one. The effort is the job's own where the model offers it and the
 * highest lower one where it does not; the time limit is the job's own. A provider that offers no model of the family
 * leaves the job on its own default.
 */
export function defaultSetting(job: JobName, provider: ProviderName = "claude", offered: readonly ModelChoice[] = KNOWN_BY_PROVIDER[provider]): JobSetting {
  const { elsewhere, ...own }: JobDefault = JOBS[job];
  const family = provider === "claude" ? claudeFamilyOf(own.model) : (elsewhere ?? claudeFamilyOf(own.model));
  const word = family === undefined ? undefined : FAMILY_ON[provider][family];
  const model = word === undefined ? undefined : latestModel(offered, word);
  if (model === undefined) return own;
  return { model: model.id, effort: effortOn(model, own.effort), ...(own.timeoutMs === undefined ? {} : { timeoutMs: own.timeoutMs }) };
}

/** The jobs whose text the user watches being written (the Teacher's turn in a conversation). Only a Claude call can show it so. */
const SHOWN_AS_WRITTEN: readonly JobName[] = ["probe"];

/**
 * What a provider's models cannot do for one kind of job, said where the user chooses that job's model (the user, 2026-12-11:
 * "Real limits ... should be stated if that model is selected for a specific task"). Only a limit the user would meet in
 * that job belongs here. One that holds for every job, or that changes nothing the user sees, is not said in the app.
 */
export function limitOf(job: JobName, provider: ProviderName): JobLimit | null {
  if (provider !== "claude" && SHOWN_AS_WRITTEN.includes(job)) {
    return { tag: "Replies arrive whole", about: `${PROVIDER_LABEL[provider]}'s models give each reply whole, when it is finished. Claude's models show a reply as it is written.` };
  }
  return null;
}
