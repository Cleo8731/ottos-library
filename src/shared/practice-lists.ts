// Practice's written items and its page, as the window sees them (milestone 3, PD-17, PD-18, PD-21, PD-22, PD-36): what the item
// writer hands back, the lists the user picks from, Home's Practice card, and the few things the user can press on a row (open it, Too easy, I know this). Nothing here touches the disk or a model.
import type { AnswerEditor } from "./answer-record.ts";
import type { SavedConversation } from "./practice-conversation.ts";
import type { OpenItemResult } from "./practice-item.ts";
import type { Check, Workspace } from "./practice.ts";

// ---- A written item (PD-17, PD-18) ---------------------------------------------------------------

/** What an item's key rests on (PD-18), recorded with the item; the result screen shows it. */
export const BASES = ["source_solution", "code_run", "tests_passed", "outside_site", "writer_answer", "key_points", "none"] as const;
export type Basis = (typeof BASES)[number];

/** Each one finishes the result's line "The key rests on: ...". */
export const BASIS_LABEL: Record<Basis, string> = {
  source_solution: "the source's own solution",
  code_run: "an answer checked by running code",
  tests_passed: "a reference solution that passed every test",
  outside_site: "the outside site's own check",
  writer_answer: "the writer's answer, not checked",
  key_points: "the key points of a good answer",
  none: "no key yet: you paste the statement and the judge reads your work",
};

/**
 * The parts of an item done in the code box (PD-26). The tests are named by their place: the example tests are e1, e2, ... in the order of
 * `exampleTests`, the hidden tests h1, h2, ... in the order of `hiddenTests`, and the test program prints one marked line for each.
 */
export interface CodeParts {
  /** The language's id, such as "python". */
  language: string;
  /** The program that loads the user's file and prints one marked line for each test. */
  testProgram: string;
  /** The reference solution as the user's file: the code that passes every test. Never sent to the window. Absent in an item written before the code box. */
  solution?: string;
  /** A starting file the user's editor opens with; null or absent for an empty file. */
  starter?: string | null;
  /** What the example tests (the ones the user sees) check, one line each, with the call and what it should give. */
  exampleTests: string[];
  /** The kinds of case the hidden tests check, one line each. The user is told the kind of case that failed, never the input. */
  hiddenTests: string[];
  dataFiles: { name: string; content: string }[];
}

/** Where an item's problem came from when it is, or models, a problem of the user's own files (PD-14): the file and the place in it. */
export interface ItemSource {
  /** The file's title. */
  title: string;
  /** "page 3, Question 4"; empty when the file gives neither. */
  where: string;
  /** "itself": the problem is served word for word; "model": the item is a new problem modelled on it. */
  as: "itself" | "model";
  /** The problem was copied from a PDF, so its text is plain text, not Markdown: the window shows its signs as they are. */
  plain: boolean;
}

/** "from "Exam 2024", page 3" or "modelled on "Exam 2024", page 3": what the item screens and the Practice page say of an item's source. */
export function sourceLine(s: ItemSource): string {
  return `${s.as === "itself" ? "from" : "modelled on"} "${s.title}"${s.where === "" ? "" : `, ${s.where}`}`;
}

/** Everything the user sees and the checks use for one item. */
export interface ItemContent {
  workspace: Workspace;
  checks: Check[];
  /** An outside problem's name and link; null for a problem the app wrote. */
  name: string | null;
  url: string | null;
  /** The problem as the user reads it; null for an outside problem the app cannot read, whose statement the user pastes (PD-17, P-15). */
  statement: string | null;
  /** About how long it takes. */
  minutes: number | null;
  /** What to notice, without the method (the first nudge, PD-24). */
  nudge: string | null;
  /** The reference solution. */
  reference: string | null;
  /** The points a good answer covers: the judge's list and the user's ticks. */
  keyPoints: string[];
  /**
   * The reference's time and space cost. Present only when speed is part of the skill the item practises (an algorithm or data-structure
   * problem): the judge may then fail a correct answer for being slower. Null when speed is not part of the skill, so a correct answer
   * is never failed for it.
   */
  costs: { time: string; space: string } | null;
  /** The answer key for an answer-key check: the values, or the short exact answer. */
  answerKey: string[] | null;
  /**
   * For an item that asks for a final answer: what kind of answer it is and the form the problem asks for. The item writer states it, the
   * judge reads it, and code decides from it what it may settle alone. Absent in an item written before the field: it then has one right
   * answer, and several values in its key may come in any order, as the writer was told then.
   */
  answerKind?: AnswerKind | null;
  /**
   * For an item done in the app (typed, or on paper): how to answer, shown in a box of its own under the problem (the user, 2026-12-18 and
   * 2026-12-21: what to hand in is kept apart from the problem). It holds the answer's parts, its form and length, its requirements (a unit,
   * a rounding, an order) and, where the answer's box does not make it plain, how to type it; the statement holds the problem and ends with
   * its question. An item written before 2026-12-21 may hold only how to type the answer, with its requirements in the statement. Absent or
   * null when nothing needs saying.
   */
  handIn?: string | null;
  /** A different problem's answer for the empty final answer box (the user, 2026-12-20). Plain text, or bare LaTeX in the formula box. */
  answerExample?: string | null;
  /**
   * For an item that asks for a final answer and marks the method too (its checks include the judge): the part of the work the learner
   * must show, in a short line ("how conservation of energy gives the speed"). Absent or null for any other item, and in an item written
   * before the field (it then asks for the work in general words).
   */
  showWork?: string | null;
  /**
   * For an item that asks for a final answer: the box it is given in, one of the app's own (a number, a list of values, a matrix or a
   * table), with only what the problem gives it (answer-record.ts). Absent or null for the plain box of several lines, and in an item
   * written before the field.
   */
  answerEditor?: AnswerEditor | null;
  /**
   * For an item done in the app (typed, or on paper): the groups of the Symbols picker its learner needs (symbols.ts, SYMBOL_GROUP_NAMES),
   * which then come first; no group is ever left out. Absent or null when the usual order serves, and in an item written before the field.
   */
  symbols?: string[] | null;
  /**
   * For an item done in the app: the id of the set of parts its drawings use (part-sets.ts; core/parts/store.ts), which adds them to the
   * drawing pad. Absent or null for an item whose drawings need none, and in an item written before the field.
   */
  partSet?: string | null;
  code: CodeParts | null;
  /** For an item that is, or is modelled on, a problem of the user's own files: where it came from. Absent in an item written before practice files. */
  source?: ItemSource | null;
  /** The picture of the page that holds the figure of a problem served as itself (a path under the study folder's `sources/practice/`); absent or null when it has none. */
  figure?: string | null;
  /**
   * For an item done on an outside site: true when the answer the user hands in is code, false when it is words, numbers or a worked
   * answer (a language lesson, a science problem). Absent in an item kept before the field, and in any other item: it counts as code,
   * so such an item asks for code as it always did.
   */
  codeAnswer?: boolean;
  /**
   * For a problem the app wrote: the course's other ideas its answer needs, by key, as its writer found them (empty when it needs none).
   * Absent in a problem of a site, the bank or the user's files, and in a written problem that is not mixed kept before the field covered
   * every written problem.
   */
  alsoUses?: string[];
  /**
   * For a judged item whose statement requires a method: the number of the key point (from 1) that names it. Judged work that does not
   * cover that point does not pass, whatever else it covers. Absent in any other item.
   */
  methodPoint?: number;
}

/** The kinds of final answer an item can ask for (fair judging, the user, 2026-12-18). */
export const ANSWER_KINDS = ["text", "number", "quantity", "values_in_order", "values_any_order", "expression", "matrix", "table", "meaning", "drawing"] as const;
export type AnswerKindName = (typeof ANSWER_KINDS)[number];

/** What an item's final answer is, in the item writer's words: its kind, whether other answers are right too, and the form asked for. */
export interface AnswerKind {
  kind: AnswerKindName;
  /** The problem has several right answers, and the key is one of them. */
  several: boolean;
  /** The form the problem asks for, in words ("rounded to 3 decimal places", "in m/s, as a number only", "expanded"); null when any correct form is right. */
  form: string | null;
}

/** The kinds as the judge and the writer read them. */
export const ANSWER_KIND_WORDS: Record<AnswerKindName, string> = {
  text: "an exact short text, such as a name, a symbol or a word",
  number: "a number",
  quantity: "a quantity with a unit",
  values_in_order: "several values in a set order, such as a point's coordinates",
  values_any_order: "several values in any order, such as the solutions of an equation",
  expression: "an expression or an equation",
  matrix: "a matrix, each entry in its place",
  table: "a table, each cell in its place",
  meaning: "a short answer judged by its meaning",
  drawing: "a drawing, right by what it shows",
};

/** Whether an outside item's answer is code (the report then asks for code); an item that does not say counts as code. */
export const answersWithCode = (content: Pick<ItemContent, "codeAnswer">): boolean => content.codeAnswer !== false;

// ---- The Practice page (PD-22) -----------------------------------------------------------------------

/** The four sorts inside each tier of In progress and Due for upkeep (PD-22). */
export const PRACTICE_SORTS = ["best", "goal", "untouched", "trouble"] as const;
export type PracticeSort = (typeof PRACTICE_SORTS)[number];

export const PRACTICE_SORT_LABEL: Record<PracticeSort, string> = {
  best: "Best order",
  goal: "Schedule date",
  untouched: "Days untouched",
  trouble: "Recent trouble",
};

/** Where a row's next item stands. */
export type RowState =
  /** The next item is written: the row opens at once. */
  | "ready"
  /** The ladder is planned and the item is being written, or waits in the writer's queue. The row does not open until it is written. */
  | "being_written"
  /** The usage stop holds the writing of the next item: it goes on at the window's reset, or at Resume now. The row does not open. */
  | "paused"
  /** The writer could not write it; opening the row tries again. */
  | "write_failed"
  /** A probing conversation about the entry is open: its next item is written when the conversation and the re-teach end (PD-17, PD-19). Pressing the row opens the conversation again. */
  | "in_conversation"
  /** The entry has no ladder yet: Plan it now. */
  | "no_ladder"
  /** The entry has no ladder yet, and its section's ladders are being planned now. */
  | "ladder_planning"
  /** The entry has no ladder yet, and the usage stop holds the planning of its section's ladders: Plan it now, or Resume now. */
  | "ladder_paused"
  /** The next problem also needs a skill the user has not started: it is written once they start it. The row's note says which. */
  | "waiting_for_skill";

/**
 * True for the states whose row opens: a written item, or one the user's press writes now (a failed write, or an item waiting for a
 * conversation to end). A row with no ladder, or with an item the writer is writing or the usage stop holds, does not open.
 */
export const rowOpens = (state: RowState): boolean => state === "ready" || state === "write_failed" || state === "in_conversation";

/** Why a row in a state that does not open cannot, in plain words (for tooltips); null for a state that opens. */
export function notOpenReason(state: RowState): string | null {
  switch (state) {
    case "being_written":
      return "Its problem is being written. It opens when it is ready.";
    case "paused":
      return "The usage stop has paused the writing of its problem. It goes on by itself when the usage window resets, or press Resume now.";
    case "no_ladder":
      return "The practice for this skill is not planned yet.";
    case "ladder_planning":
      return "Its ladder is being planned.";
    case "ladder_paused":
      return "The usage stop has paused the planning of its ladder.";
    case "waiting_for_skill":
      return "Its next problem also needs a skill you have not started yet.";
    default:
      return null;
  }
}

/** True for the states of a row with no ladder. */
export const hasNoLadder = (state: RowState): boolean => state === "no_ladder" || state === "ladder_planning" || state === "ladder_paused";

/** What the usage stop holds of Practice's background work, for the notice with Resume now. */
export interface PracticeHeld {
  /** Rows whose next item waits to be written. */
  items: number;
  /** Sections whose ladders wait to be planned. */
  sections: number;
  /** The usage stop's sentence: how high the usage is, and when the work goes on by itself. */
  text: string;
  /** When the writing goes on ("5:10 AM"), for a line too short for the sentence; absent when the reset time is not known. */
  until?: string;
}

/** "Writing is paused: 2 problems wait to be written, and the ladders of 1 section wait to be planned.": what waits, before the stop's sentence. */
export function heldLine(held: PracticeHeld): string {
  const parts: string[] = [];
  if (held.items > 0) parts.push(`${held.items} ${held.items === 1 ? "problem waits" : "problems wait"} to be written`);
  if (held.sections > 0) parts.push(`the ladders of ${held.sections} ${held.sections === 1 ? "section wait" : "sections wait"} to be planned`);
  return parts.length === 0 ? "Practice's writing is paused." : `Writing is paused: ${parts.join(", and ")}.`;
}

/** Home's line for the same stop: "Writing problems is paused until 5:10 AM." What is written already can still be practised. */
export function heldShort(held: PracticeHeld): string {
  const what = held.items === 0 && held.sections > 0 ? "Planning ladders" : "Writing problems";
  return `${what} is paused${held.until === undefined ? "" : ` until ${held.until}`}.`;
}

export interface PracticeRow {
  /** A missing ladder may simply be unplanned. Only a failed plan can be retried. */
  ladderFailed?: boolean;
  entryId: number;
  subject: string;
  subjectName: string;
  section: string;
  key: string;
  title: string;
  kind: "skill" | "capstone";
  phase: "new" | "climbing" | "mastered";
  rung: number;
  /** How many rungs the ladder has; 0 while it is not planned. */
  rungCount: number;
  /** The last rung the selected courses need. */
  target?: number | null;
  /** Where the next item is done, in words: "on Khan Academy", "in the app", "on paper", "in the code box". Null when there is no ladder. */
  where: string | null;
  /** About how many minutes the next item takes, once it is written. */
  minutes: number | null;
  state: RowState;
  /** Why the next item could not be written, or why the section's ladders wait, in plain words. */
  note: string | null;
  /** A mastered entry's next upkeep day; null when its subject is Off (nothing is scheduled) or the entry is not mastered. */
  dueOn: string | null;
  /** The last day the user worked on it: a result or their word. */
  lastDay: string | null;
  /** For a skill mastered for the shown courses that still climbs for courses the filter leaves out: those courses' names. */
  inProgressFor?: string;
  /** Where the next item's problem came from, when it is or models a problem of the user's own files: `"Exam 2024", page 3`. Absent otherwise. */
  from?: string | null;
}

/** "Past tense · rung 2 of 5 · on Khan Academy · about 25 min": the line a row, and Home's card, say. */
export function rowLine(row: PracticeRow, withName = true): string {
  const rung = row.phase === "mastered" ? "mastered" : row.rungCount > 0 ? `rung ${row.rung} of ${row.rungCount}` : null;
  return [withName ? row.title : null, rung, row.where, row.minutes === null ? null : `about ${row.minutes} min`, row.from ?? null].filter((x): x is string => x !== null).join(" · ");
}

/** The entries in the scope of one dated goal, in a list's first tier. */
export interface GoalGroup {
  goalId: number;
  goalName: string;
  /** The goal's day, "YYYY-MM-DD". */
  dueDate: string;
  rows: PracticeRow[];
}

/** One list: its first tier (grouped under the goals) and its second. */
export interface PracticeList {
  tier1: GoalGroup[];
  tier2: PracticeRow[];
  count: number;
}

export interface PracticeSubjectInfo {
  code: string;
  name: string;
  /** True when the subject has Practice entries at all. */
  hasPractice: boolean;
  /** The sections that have Practice entries, in the course plan's order, each with its chapter: what the filter can narrow to. */
  sections: { title: string; chapter: string | null }[];
}

/** How the filter names one section of one subject. */
export const filterSectionKey = (subject: string, section: string): string => `${subject}/${section}`;

/** What the Practice page is narrowed to: courses ticked whole, and sections ticked on their own (as `filterSectionKey`). */
export interface PracticeFilter {
  subjects: string[];
  sections: string[];
}

type FilterCourse = Pick<PracticeSubjectInfo, "code" | "sections">;

/** True when a section's rows are shown because the section, or its whole course, is ticked. */
export function filterShowsSection(filter: PracticeFilter, subject: string, section: string): boolean {
  return filter.subjects.includes(subject) || filter.sections.includes(filterSectionKey(subject, section));
}

/** How much of some sections of a course is ticked: all of them, some, or none (a box that shows a dash). */
export function filterState(filter: PracticeFilter, course: FilterCourse, titles: readonly string[] = course.sections.map((s) => s.title)): "all" | "some" | "none" {
  if (filter.subjects.includes(course.code)) return "all";
  const ticked = titles.filter((t) => filter.sections.includes(filterSectionKey(course.code, t))).length;
  return ticked === 0 ? "none" : ticked === titles.length ? "all" : "some";
}

/**
 * Ticks or unticks some sections of a course (one section, a chapter's, or all of them). A course with every section ticked is
 * kept as the course ticked whole, so a section its plan gains later is shown too; a tick taken from a course ticked whole
 * leaves its other sections ticked on their own.
 */
export function tickFilter(filter: PracticeFilter, course: FilterCourse, titles: readonly string[], on: boolean): PracticeFilter {
  const all = course.sections.map((s) => s.title);
  const before = all.filter((t) => filterShowsSection(filter, course.code, t));
  const after = on ? all.filter((t) => before.includes(t) || titles.includes(t)) : before.filter((t) => !titles.includes(t));
  const whole = all.length > 0 ? after.length === all.length : on;
  const ownKeys = new Set(all.map((t) => filterSectionKey(course.code, t)));
  return {
    subjects: [...filter.subjects.filter((c) => c !== course.code), ...(whole ? [course.code] : [])],
    sections: [...filter.sections.filter((k) => !ownKeys.has(k)), ...(whole ? [] : after.map((t) => filterSectionKey(course.code, t)))],
  };
}

/**
 * An entry of a Practice plan that has not joined New yet. A skill waits for its concept to be started: its lesson in Learn ends, or its
 * section is ticked as studied before. A capstone waits for every skill it needs to be mastered (PD-8, PD-9).
 */
export interface PracticeWaitingRow {
  entryId: number;
  kind: "skill" | "capstone";
  title: string;
  /** A skill's note, for Take the lesson; null for a capstone. */
  noteId: string | null;
  /**
   * What the entry waits for: a skill of a course the app teaches waits for its lesson; a skill of a course learned in class needs no lesson and
   * waits only for its note to be written, and then, when the course follows its class's timetable, for the class to cover its topic; a
   * capstone waits for its skills.
   */
  waitsFor: "lesson" | "note" | "skills" | "class";
  /** For "class": the timetable's topic the class has not covered yet, with the day it counts as covered. Null otherwise. */
  topic: { subject: string; id: number; title: string; day: string } | null;
  /** A capstone's skills that are not mastered yet, by title; empty for a skill. */
  needs: string[];
}

/** One section's entries that wait to join New, in teaching order. */
export interface PracticeWaitingSection {
  subject: string;
  subjectName: string;
  section: string;
  rows: PracticeWaitingRow[];
}

export interface PracticePageView {
  /** The study day the page is worked out for. */
  today: string;
  sort: PracticeSort;
  /** The subjects the page is limited to; null shows every subject. */
  filter: string[] | null;
  subjects: PracticeSubjectInfo[];
  inProgress: PracticeList;
  due: PracticeList;
  fresh: PracticeList;
  /**
   * The entries of the Practice plans that have not joined New, by section in teaching order, for the subjects shown. The page shows
   * them on their own page, so a plan's skills never seem to be missing while they wait for their lessons.
   */
  waiting: PracticeWaitingSection[];
  /** Every mastered entry, the one due first first (All mastered skills). */
  mastered: PracticeRow[];
  /** What the usage stop holds while it holds the item writing or the ladder planning; null otherwise. Counted on the subjects shown. */
  held: PracticeHeld | null;
  /** A Practice conversation or re-teach waiting for the user, so the page can say so and offer Continue; null when none is. */
  saved: SavedConversation | null;
}

export interface PracticePageOptions {
  sort: PracticeSort;
  subjects: string[] | null;
  /** Sections ticked on their own, as `filterSectionKey`. A row is shown when its course or its section is ticked; with nothing ticked, every row is. */
  sections?: string[] | null;
}

export type KnowResult = { ok: true; wordId: number; nextDue: string | null } | { ok: false; reason: string };

// ---- Home's Practice card (PD-36) ---------------------------------------------------------------------

export interface HomePractice {
  /** True when any subject has Practice entries; the card shows nothing otherwise. */
  any: boolean;
  fresh: number;
  inProgress: number;
  due: number;
  /** The top entry by Best order, which the card opens; null when no list has an entry. */
  top: { entryId: number; title: string; subjectName: string; minutes: number | null; list: "in_progress" | "due" | "new"; state: RowState } | null;
  /** Items still being written. */
  writing: number;
  /** What the usage stop holds of Practice's background work; null when it holds nothing. */
  held: PracticeHeld | null;
  /** A Practice conversation or re-teach waiting for the user (RD-43's line, for Practice, PD-36); null when none is. */
  saved: SavedConversation | null;
}

export interface PracticeListsApi {
  getPracticePage(options: PracticePageOptions): Promise<PracticePageView>;
  /** Opens a row: the entry's waiting item, written now past the usage stop when it is not written yet. */
  openPracticeEntry(entryId: number): Promise<OpenItemResult>;
  retryPracticeItems(entryIds: number[]): Promise<void>;
  /** Too easy, move me up (PD-11). */
  practiceTooEasy(entryId: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** I know this (PD-21): a Good review today. The result carries what Undo needs. */
  practiceKnowThis(entryId: number): Promise<KnowResult>;
  undoPracticeKnowThis(wordId: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  getHomePractice(): Promise<HomePractice>;
  onPracticeChanged(callback: () => void): () => void;
}

export const PRACTICE_LIST_CHANNELS = {
  getPracticePage: "otto:get-practice-page",
  openPracticeEntry: "otto:open-practice-entry",
  retryPracticeItems: "otto:retry-practice-items",
  practiceTooEasy: "otto:practice-too-easy",
  practiceKnowThis: "otto:practice-know-this",
  undoPracticeKnowThis: "otto:undo-practice-know-this",
  getHomePractice: "otto:get-home-practice",
  practiceChanged: "otto:practice-changed",
} as const;
