// The course plans and the writing of their notes, as the window sees them. The plan's
// own shape (what the course planner returns) is here too, because the yes page shows
// it. Nothing here touches the disk or a model.

import type { SavedPage, SubjectMode } from "./first-run.ts";
import type { MaterialNeeds, SortedFile } from "./materials.ts";
import type { TimetableNeeds } from "./timetable.ts";

/** Depth levels (M7). A plan suggests one for each concept; the user may change it. */
export const DEPTHS = ["Reference", "Recognize", "Understand", "Apply"] as const;
export type Depth = (typeof DEPTHS)[number];

/** A saved passage a concept's note should be written from: the source and where the passage starts. */
export interface PlanPassage {
  /** A saved source's id, for example web-03. */
  source: string;
  /** The passage's first words, copied from the saved text; code does not check them. */
  startsWith: string;
  /** What the passage gives the note. */
  about: string;
}

export interface PlanConcept {
  /** The plan's own name for the concept: lowercase words joined by dashes. */
  key: string;
  title: string;
  /** One sentence on the single idea the note will hold. */
  idea: string;
  /** Key terms; the first is the main one. */
  terms: string[];
  /** "pattern" is a coding or design pattern, which has a key insight (M29). */
  kind: "idea" | "pattern";
  keyInsight?: string | undefined;
  depth: Depth;
  /** Why this depth, in a sentence. */
  depthReason: string;
  /** Concepts to study before this one: plan keys, or the ids of notes the Library already has. */
  prerequisites: string[];
  /** The parent idea, a plan key or an existing note's id; null for none. */
  kindOf: string | null;
  /** The id of a note the Library already has for this concept (nothing is written), or null. */
  existingNote: string | null;
  /** What this course needs the learner to know or do from that note. Null for a new note, absent in older plans and lenses. */
  needs?: string | null | undefined;
  passages: PlanPassage[];
  /**
   * One sentence on why the idea matters in this course: the course's lens on the note (SN-2). Plans made
   * before lenses existed have none, so every reader treats it as optional.
   */
  whyHere?: string | undefined;
  /**
   * Move C (SN-8): the id of a Library note that mixes this general idea with its first course's specifics.
   * After the yes this concept is written as a general note (id `lib-NN`) and the old note is trimmed.
   */
  splitFrom?: string | null | undefined;
}

export interface PlanSection {
  title: string;
  /**
   * The chapter the section belongs to: the title of a larger part of the course that brings several sections together. Null or
   * absent when the section stands outside a chapter; a course may have no chapters at all. A chapter is only this name on its
   * sections: the section stays the unit the rest of the app works with (the user, 2026-12-12).
   */
  chapter?: string | null | undefined;
  /** In teaching order. */
  concepts: PlanConcept[];
  /**
   * The planner's reason, to the user, when it judged from their words that they have studied this section before (for example the
   * parts of a course that earlier exams covered); null or absent when not. The yes page shows it as a tick the user can change.
   */
  studiedBefore?: string | null | undefined;
}

/** Sections that stand together in a course's order: the sections of one chapter, or one section that stands outside a chapter. */
export interface ChapterRun<T> {
  /** The chapter's title; null for a section outside a chapter (the run then holds that one section). */
  chapter: string | null;
  /** Whether a chapter of this title came earlier in the course: this run is the chapter again, further on. */
  again: boolean;
  /** A key that tells this run from every other run of the course, and stays the same while the course's sections do. */
  key: string;
  sections: T[];
}

/**
 * A course's sections under their chapters, in the course's own order. The order is the teaching order and is never changed to
 * bring a chapter's sections together: a chapter whose sections do not all stand together comes back as a run of its own, marked
 * `again`. That happens when concepts added later join a chapter the course has passed.
 */
export function chapterRuns<T extends { chapter?: string | null | undefined }>(sections: readonly T[]): ChapterRun<T>[] {
  const runs: ChapterRun<T>[] = [];
  const seen = new Map<string, number>();
  sections.forEach((section, i) => {
    const chapter = section.chapter ?? null;
    const last = runs[runs.length - 1];
    if (chapter !== null && last !== undefined && last.chapter === chapter) {
      last.sections.push(section);
      return;
    }
    if (chapter === null) {
      runs.push({ chapter, again: false, key: `section-${i}`, sections: [section] });
      return;
    }
    const times = seen.get(chapter) ?? 0;
    seen.set(chapter, times + 1);
    runs.push({ chapter, again: times > 0, key: times === 0 ? chapter : `${chapter}#${times + 1}`, sections: [section] });
  });
  return runs;
}

/** A detail an earlier concept deliberately sets up for a later one (M28.3). */
export interface ForwardLink {
  earlier: string;
  later: string;
  /** The exact detail, example or notation, in the words both notes use. */
  detail: string;
}

/**
 * A concept the pages of an imported course assume or clearly need but never teach (M27):
 * a recommended addition. It is offered to the user and written only if they tick it, from
 * web research like a concept of a planned course, so it has no passages.
 */
export interface PlanAddition extends PlanConcept {
  /** One sentence to the user, in plain words: why the course needs it. */
  reason: string;
  /** The title of the section it joins when the user ticks it; null or absent when it fits none, and it then stands under "Other concepts". */
  section?: string | null | undefined;
}

/**
 * A passage of the user's files that the planner is sure is padding for this learner (course
 * promotion, an author's bio, an anecdote, an example that is only there for the writing). The
 * user is not asked; the writer is told to build nothing from it.
 */
export interface PaddingPassage {
  /** The user's page, for example yours-01. */
  source: string;
  /** The passage's first words, copied from the page; code does not check them. */
  startsWith: string;
  /** What kind of padding it is, in a few words. */
  about: string;
}

/**
 * A passage of the user's files that the planner could not tell is material or padding for this
 * learner. The yes page shows it ticked as the planner recommends, and the user may change that; only a ticked one is taught.
 */
export interface UnsurePassage {
  /** The plan's own name for it: lowercase words joined by dashes. */
  key: string;
  source: string;
  startsWith: string;
  /** A short quote or a summary of the passage, for the user to read. */
  summary: string;
  /** What the planner recommends: true to teach it. Absent in a plan from before it recommended. */
  teach?: boolean;
  /** One sentence to the user: what the planner recommends, and why. */
  reason: string;
  /** The key of the concept of this plan whose note it goes into when it is ticked. */
  concept: string;
}

export interface CoursePlan {
  /** What the course covers, how many concepts it has, and why that is a sensible size. */
  summary: string;
  /** Tables of contents and syllabi the plan was modelled on; none for a course made from the user's pages. */
  references: { title: string; url: string }[];
  /** The concepts to write, in teaching order. For an imported course: the concepts the user's pages teach. */
  sections: PlanSection[];
  forwardLinks: ForwardLink[];
  /** An imported course's recommended additions, in teaching order; absent for a planned course. */
  additions?: PlanAddition[];
  /** Passages of the user's files judged to be padding; absent when there are none or no files. */
  padding?: PaddingPassage[];
  /** Passages of the user's files the planner is unsure about, with what it recommends; the user has the last word on the yes page. */
  unsure?: UnsurePassage[];
  /** What the planner said each of the user's files is and may be used for; absent when it sorted none. The course's Materials keeps the uses in force. */
  files?: SortedFile[];
  /** A plan for later material: what the new extra reading adds to ideas the course has. Taken up when the plan arrives; it waits for no yes. */
  improves?: PlanImprovement[];
}

/** What extra reading adds to an idea the course has already (the user, 2026-12-23). The app adds it to that idea's note. */
export interface PlanImprovement {
  /** The key of the course's concept. */
  concept: string;
  /** Where the extra reading has it. */
  passages: PlanPassage[];
  /** One sentence to the user: what the passage has that the note does not. */
  adds: string;
}

/** The user's changes to a plan before the yes (M28.1). */
export interface PlanEdits {
  depth: Record<string, Depth>;
  dropped: string[];
  /** The keys of the recommended additions the user ticked; only these are written. */
  added: string[];
  /** The keys of the unsure passages the user ticked, and of those they unticked. The rest stand as the planner recommends. */
  taught: string[];
  leftOut?: string[] | undefined;
  /** The user's "Studied before" ticks on the yes page, by section title, where they chose; the planner's own marks stand for the rest. */
  studied?: Record<string, boolean> | undefined;
  /** The user's ticks on single concepts, by key. A concept with none follows its section. Ticking a section clears those of its concepts. */
  studiedConcepts?: Record<string, boolean> | undefined;
}

/**
 * What the latest refine of a plan changed (M28.1): the keys of the concepts it added and the ones
 * it changed, the titles of the ones it dropped, and the planner's one line on what it did. It is
 * kept until the next refine (or Plan again) and shows on the yes page.
 */
export interface RefineMarks {
  added: string[];
  changed: string[];
  dropped: string[];
  summary: string;
}

/**
 * What the app changed in a plan whose answer from the planner failed the app's checks twice (the
 * planner's one rewrite included) but had the plan's shape: code repaired what it could, and the yes
 * page shows the list. Kept until the plan is made again or refined.
 */
export interface PlanRepairs {
  /** One plain sentence each: what was wrong, and what the app did about it. */
  problems: string[];
  /** The keys of the concepts and additions the app changed. */
  fixed: string[];
  /**
   * Those of the two lists that change what is taught or in what order, which is all the yes page shows
   * (repair-kinds.ts). A plan saved before the app told them apart has none.
   */
  told?: { problems: string[]; fixed: string[] };
}

/** Which plan of a subject a click on the yes page is about: the course, or the plan for pages added later. */
export type PlanPart = "course" | "more";

// ---- What the window shows -----------------------------------------------------------

/**
 * Where a subject's course stands: its files waiting for the user's look before anything is planned from them ("files"), planning,
 * waiting for the yes, writing its notes ("writing": a note is
 * being written or waits its turn), resting with the rest written as the user gets close to them ("ahead":
 * nothing is being written, and some notes are not written yet), or done (every note is written).
 */
export type CourseStage = "files" | "queued" | "planning" | "ready" | "writing" | "ahead" | "done" | "failed";

export interface ConceptView {
  key: string;
  title: string;
  idea: string;
  kind: "idea" | "pattern";
  keyInsight: string | null;
  depth: Depth;
  depthReason: string;
  dropped: boolean;
  /** Whether the concept is ticked "Studied before": the user's tick on it, else its section's. */
  studied: boolean;
  /** The note the Library already has for it, or null. */
  existingNote: string | null;
  unwritten: boolean;
  /** For a note the Library has: whether the depth asked here goes deeper than its finished lessons taught, so a lesson that goes deeper is owed. */
  deeper: boolean;
  /** Titles of the concepts to study first. */
  prerequisites: string[];
  /** Titles of the concepts that need this one (dropping it removes the link). */
  neededBy: string[];
  /** The names of the user's pages the concept is written from; empty for a planned course. */
  fromPages: string[];
  /** Why the idea matters in this course (the course's lens); null for a plan made before lenses. */
  whyHere: string | null;
  /** What the latest refine did to it: "new" or "changed"; null when it left it alone. */
  mark: ConceptMark | null;
  /** True when a repair the yes page shows changed this concept. */
  fixed: boolean;
}

export type ConceptMark = "new" | "changed";

/** A recommended addition on the yes page: listed apart from the concepts from the pages, unticked until the user ticks it. */
export interface AdditionView {
  key: string;
  title: string;
  idea: string;
  kind: "idea" | "pattern";
  keyInsight: string | null;
  depth: Depth;
  depthReason: string;
  /** Why the course needs it, to the user. */
  reason: string;
  /** The title of the section it joins when it is ticked; null when it fits none. */
  section: string | null;
  ticked: boolean;
  /** Titles of the concepts to study first. */
  prerequisites: string[];
  /** Titles of the ticked concepts that need this one. */
  neededBy: string[];
  mark: ConceptMark | null;
  /** True when a repair the yes page shows changed this addition. */
  fixed: boolean;
}

/** An unsure passage on the yes page: ticked as the planner recommends until the user changes it. */
export interface UnsureView {
  key: string;
  /** A short quote or a summary of the passage. */
  summary: string;
  /** The name of the file it is from. */
  file: string;
  /** What the planner recommends and why, to the user. */
  reason: string;
  ticked: boolean;
  /** The title of the concept it would go into, or null. */
  concept: string | null;
}

export interface SectionView {
  title: string;
  /** The chapter the section belongs to, or null when it stands outside one. */
  chapter: string | null;
  concepts: ConceptView[];
  /** Whether every concept the section keeps is ticked "Studied before". */
  studied: boolean;
  /** Whether some of them are ticked and some are not: the section's box shows a dash. */
  studiedSome: boolean;
}

/** A section of a course after its yes, with its "Studied before" mark (studied.ts), as the course's card lists them. */
export interface StudiedSectionView {
  title: string;
  /** The chapter the section belongs to, or null when it stands outside one. */
  chapter: string | null;
  /** How many of its concepts are in the course (not dropped). */
  concepts: number;
  /** The keys of those concepts, in teaching order: the Library's outline lists a section's notes by them. */
  keys: string[];
  /** Whether every concept of the section counts as studied before. */
  studied: boolean;
  /** Whether some of its concepts do and some do not: the section's box shows a dash. */
  some: boolean;
  /** Its concepts in teaching order, each with its own tick, for the course's settings. */
  items: StudiedConceptView[];
}

/** One concept of a section in the course's settings: its name, the one idea its note holds, its depth in this course, and whether it counts as studied before. */
export interface StudiedConceptView {
  key: string;
  title: string;
  idea: string;
  depth: Depth;
  studied: boolean;
}

export type QueueStatus = "shell" | "queued" | "writing" | "done" | "failed" | "dropped" | "existing";

export interface QueueItemView {
  key: string;
  noteId: string;
  title: string;
  status: QueueStatus;
  /** Where a reused note stands in the course writing it. Its own placement stays "existing". */
  sharedStatus?: QueueStatus;
  /** Other courses will still hold this failed note if it is dropped here. */
  sharedFailure?: boolean;
  /** Plain words on why a note failed, or null. */
  problem: string | null;
  /** Titles of the notes this one waits for. */
  waitingFor: string[];
  /** Keys of the course's notes still to be written that this one builds on: it is written after them. */
  after: string[];
  /** True when the user asked for it (Write now, Write more now, Try again): it starts even past the usage stop. */
  asked: boolean;
  /** True when it was asked for with Write now: it goes first, and "Put them back" leaves it. */
  urgent: boolean;
}

/** The state of the note itself. A reuse without an outstanding writer has its text already. */
export function writingStatus(item: QueueItemView): QueueStatus {
  return item.status === "existing" ? item.sharedStatus ?? "done" : item.status;
}

/** Count a course's notes in four separate groups. Only notes the writer has started are being written. */
export function writingCounts(course: Pick<SubjectCourse, "queue">) {
  const counts = { total: 0, written: 0, writing: 0, notWritten: 0, failed: 0 };
  for (const item of course.queue) {
    const status = writingStatus(item);
    if (status === "dropped") continue;
    counts.total++;
    if (status === "done") counts.written++;
    else if (status === "writing") counts.writing++;
    else if (status === "failed") counts.failed++;
    else counts.notWritten++;
  }
  return counts;
}

/** Where the plan for pages added later stands. "files": the new files wait for the user's look. "nothing": the pages bring no new concept, which Home says in one line. */
export type MoreStage = "files" | "queued" | "planning" | "ready" | "failed" | "nothing";

/**
 * The "Refine the plan" area of a plan (M28.1): where it stands and what the user may do.
 * Before a yes a refine may change anything in the plan; after the course's yes it only adds
 * concepts, which come back as a plan for later concepts, for a yes of their own.
 */
/** A file of the course that a refine could read: one no plan has read yet. Files are given in the course's Materials. */
export interface RefineFile {
  id: string;
  /** The name the file had when it was given. */
  name: string;
  /** Where the file was inside its zip or folder; null for a file given alone. */
  path: string | null;
  /** What the file is, in free words ("Lecture slides, week 3"); empty when nobody has said. */
  kind: string;
  /** True when the file only fills gaps: it never decides what the course contains. */
  forGaps: boolean;
  /** True when the next refine reads it. */
  picked: boolean;
}

export interface RefineView {
  /** The plan stays editable while a refine or a confirmation runs. A failure belongs to the action that started it. */
  stage: "idle" | "refining" | "failed" | "confirming" | "confirmation_failed";
  /** Why the action failed or what is holding it up. */
  note: string | null;
  /** Why a refine cannot be started now, in plain words; null when it can. */
  blocked: string | null;
  /** The course's files a refine could read, the ones picked for the next refine marked. */
  files: RefineFile[];
  /** True after the course's yes: the refine can only add concepts. */
  addsOnly: boolean;
}

/** A day the user prepares for, as a course's yes page reads it: its name, its day and how many days are left before it. */
export interface GoalDate {
  name: string;
  dueDate: string;
  days: number;
}

/** The minutes one lesson is counted at. Provisional, not measured: no lesson's length has been timed in the app yet. */
export const LESSON_MINUTES = 15;

/**
 * The pace a date asks for: how many lessons a day it takes to have every lesson before the date, or how many a week when that
 * is under one a day. It is rounded up, since a pace rounded down would not get there.
 */
export function lessonPace(lessons: number, days: number): { count: number; per: "day" | "week" } {
  const perDay = lessons / Math.max(1, days);
  return perDay >= 1 ? { count: Math.ceil(perDay), per: "day" } : { count: Math.min(lessons, Math.ceil(perDay * 7)), per: "week" };
}

/** What a plan's yes page shows: the course's own, or the plan for pages added later. */
/** What a plan's yes sets writing at once (at-yes.ts): how many notes, and how many of them are of concepts ticked studied before. */
export interface AtYesView {
  total: number;
  studied: number;
}

export interface PlanCounts {
  concepts: number;
  newNotes: number;
  lessons: number;
  deeper: number;
}

export interface PlanPartView {
  /** The plan's summary line. */
  summary: string | null;
  references: { title: string; url: string }[];
  /** The concepts for the yes page, in teaching order. */
  sections: SectionView[];
  /** The recommended additions of an imported course; empty otherwise. */
  additions: AdditionView[];
  /** The passages of the user's files the planner is unsure about; empty when none. */
  unsure: UnsureView[];
  /** What the latest refine did (its one line, and the concepts it dropped); null when the plan was not refined. */
  refined: { summary: string; dropped: string[] } | null;
  /** The repairs of the planner's answer that change what is taught or in what order, as plain sentences; null when there are none. */
  repairs: string[] | null;
  /** What the yes sets writing at once; null when no plan waits for its yes. */
  atYes: AtYesView | null;
  counts: PlanCounts | null;
  refine: RefineView;
}

/** The plan for the concepts that pages added later bring (imported course). */
export interface MoreCourse extends PlanPartView {
  stage: MoreStage;
  /** Plain words: why it failed, or what it is waiting for. */
  note: string | null;
  /** The names of the pages it reads. */
  pages: string[];
  /** The ids of those pages; while they wait for the user's look, of every file that came. */
  files: string[];
  /** What the user wrote in a refine that asked for it; empty for pages added later. */
  text: string;
}

/** One idea whose depth the planner would change now, on the list the user decides from. */
export interface DepthChange {
  key: string;
  noteId: string;
  title: string;
  from: Depth;
  to: Depth;
  /** One sentence to the user: why the idea would have the new depth. */
  reason: string;
  /** What the idea is, in one line. */
  idea: string;
  /** True when the new depth goes past what the user was taught, so Learn gives a lesson that goes deeper. */
  deeperLesson: boolean;
  /** True for an idea the user has practised that would leave Practice. */
  practised: boolean;
}

/**
 * A course's depths gone over again, after what the user wants from it changed. "waiting" and "running": the planner is not done; "ready":
 * the list waits for the user; "nothing": every depth fits; "failed": the call did not work out. Null on the course when nothing is open.
 */
export interface DepthReviewView {
  stage: "waiting" | "running" | "ready" | "nothing" | "failed";
  /** Plain words: why it failed, or what it is waiting for. */
  note: string | null;
  /** How the planner read the user's words, to the user. */
  reading: string | null;
  /** The sections with a change, in teaching order. */
  sections: { title: string; changes: DepthChange[] }[];
}

export interface SubjectCourse extends PlanPartView {
  code: string;
  name: string;
  /** How many courses were made before this one (0 for the first), as a note's placement counts it: the course's colour comes from it. */
  order: number;
  /** "course": made from the user's pages; "taught": planned by the app. */
  mode: SubjectMode;
  /** True for a course made from the user's pages and learned in their class (M27): no lessons unless asked, every note written at once. */
  inClass: boolean;
  /** What the user wants from the course, in their own words; empty for a course made before the app asked for them. */
  purpose: string;
  stage: CourseStage;
  /** Plain words: why planning failed, or what it is waiting for. */
  note: string | null;
  /** The writing queue once the plan has its yes. */
  queue: QueueItemView[];
  /** How many of this course's notes are written (or on their way) and not started in Learn yet: the notes ahead of the user. */
  ahead: number;
  /** How many of this course's written notes are for concepts the user has not started. */
  writtenUnstarted: number;
  /** How many notes the app keeps written ahead of the user in this course (the Librarian's NOTES_AHEAD); null when every note is written at once (a course learned in class). */
  keepAhead: number | null;
  /** How many of this course's notes are written at the same time now: the user's number while notes they asked for in this course are
   * left, else the app's own (shared with the other courses that have no number). */
  atOnce: number;
  /** True while the course writes in a pool of its own, at the user's number; false while it shares the app's pool. */
  atOnceOwn: boolean;
  /**
   * The nearest day ahead that the user prepares for with this course, with the days from today to the day before it, for the
   * pace line beside the yes button; null when there is none, or the course is learned in class and needs no lessons.
   */
  goalDate: GoalDate | null;
  /** The plan for pages added later, while one is open; null otherwise. */
  more: MoreCourse | null;
  /** The course's depths gone over again from what the user wants now, until the user has settled the list; null when nothing is open. */
  depths: DepthReviewView | null;
  /** The course's sections with their "Studied before" marks, once the plan has its yes; empty before. */
  studiedSections: StudiedSectionView[];
  /** What the course's materials wait for. */
  materials: MaterialNeeds;
  /** What the course's timetable waits for. */
  timetable: TimetableNeeds;
}

/**
 * A concept whose note is not written yet, as the Library's reader shows it: what the plan says about it,
 * its links, and where its writing stands. It has no note file.
 */
export interface ShellView {
  /** The note id it will have, such as ab-63. */
  id: string;
  /** The plan's own name for it, with the subject code: what "Write now" is sent with. */
  subject: string;
  key: string;
  /** The subject's name as the user sees it. */
  subjectName: string;
  title: string;
  idea: string;
  keyInsight: string | null;
  kind: "idea" | "pattern";
  depth: Depth;
  depthReason: string;
  terms: string[];
  /** The section of the plan it is in; null when none holds it. */
  section: string | null;
  /** Note ids to study first (concepts of the plan that are not dropped, and notes the Library already had). */
  prerequisites: string[];
  /** The parent idea's note id, or null. */
  kindOf: string | null;
  /** "shell": not released for writing; "queued": waiting its turn; "writing": being written now; "failed": could not be written. */
  status: "shell" | "queued" | "writing" | "failed";
  /** Plain words on why a note failed; null otherwise. */
  problem: string | null;
  /** Titles of the notes it waits for before it can be written; empty when it is not waiting. */
  waitingFor: string[];
  /** The notes it waits for that could not be written: it is not written until each is written again or dropped. */
  failedFirst: { id: string; title: string }[];
  /** The sentence that says why nothing is being written now (a pause or the usage stop), or null. */
  held: string | null;
}

/** Why the Librarian is waiting, in words for the screen. */
export interface LibrarianPause {
  /** When it tries again, ISO 8601 in UTC; null when it does not know. */
  until: string | null;
  why: "usage_limit" | "usage_stop" | "signed_out" | "account_problem" | "unreachable";
  text: string;
}

export interface CoursesView {
  subjects: SubjectCourse[];
  pause: LibrarianPause | null;
}

/** Seconds one note takes to research and write (measured about 61 s, 2026-11-24). */
export const SECONDS_PER_NOTE = 61;

/**
 * About how many minutes these notes take to write, `atOnce` at the same time: the writer starts as many as it may, and a note
 * only after the notes of the list it builds on. So a chain of notes that build on one another takes its length, whatever the number.
 */
export function writingMinutes(notes: readonly Pick<QueueItemView, "key" | "after">[], atOnce: number): number {
  const left = new Map(notes.map((n) => [n.key, n.after]));
  let rounds = 0;
  while (left.size > 0) {
    const ready = [...left].filter(([, after]) => !after.some((k) => left.has(k))).slice(0, Math.max(1, atOnce));
    // Notes that wait for one another in a ring would never be ready; the writer does not meet one, and the count ends here.
    for (const [key] of ready.length > 0 ? ready : [...left].slice(0, 1)) left.delete(key);
    rounds += 1;
  }
  return Math.max(1, Math.round((rounds * SECONDS_PER_NOTE) / 60));
}

// ---- The claims the reader shows ----------------------------------------------------

/** How one claim is marked in the note's text, and what a click on the mark shows. */
export interface ClaimMark {
  id: string;
  /** The mark's words, for example "(web: Khan Academy)" or "(disputed)". */
  text: string;
  tone: "source" | "computed" | "reasoned" | "doubt";
  /** The saved source a quote claim rests on (its id); null for a computed, reasoned or disputed claim. */
  source: string | null;
}

/** One saved source of a note, as the reader's Sources card names it. */
export interface NoteSourceInfo {
  id: string;
  /** What the source is, so its line can open its row in the Materials of its course; null when it is no longer saved. */
  kind: "yours" | "web" | "extract" | null;
  /** The codes of the courses the source belongs to. */
  courses: string[];
  /** The short name claims cite, for example "Khan Academy"; the id when the source is no longer saved. */
  name: string;
  /** The page's own title; empty when unknown. */
  title: string;
}

/** One course's line under a note in the Library's reader (SN-3): the course, the depth it gives the note, and why the idea matters there. */
export interface NoteLensView {
  /** The course's code and its name as the user sees it. */
  subject: string;
  subjectName: string;
  depth: Depth;
  /** Why the idea matters in this course; null for a course planned before that line existed. */
  whyHere: string | null;
}

/** A note's claims, ready for the reader: the marks to show in place of the anchors, and the note's sources. */
export interface NoteClaimsView {
  marks: ClaimMark[];
  /** The note's sources in the note's own order: the order the reader numbers them in. */
  sources: NoteSourceInfo[];
}

/** What a click on a claim's mark shows (M33, M36). */
export interface ClaimDetail {
  id: string;
  /** The claim's sentence in the note. */
  sentence: string;
  /** The claim's mark as the note shows it: what it rests on, or "(disputed)". */
  mark: string;
  /** What the claim rests on, as a mark. It is `mark` again unless the claim is in doubt. */
  basisMark: string;
  /** True when the writer marked the claim because trustworthy sources disagree (M33.1). */
  disputed: boolean;
  basis:
    | {
        kind: "quote";
        /** The saved source's id, for its reference and the section the quote stands in. */
        sourceId: string;
        sourceName: string;
        title: string;
        url: string;
        before: string;
        quote: string;
        after: string;
        /** Whether the saved text goes on past what `before` and `after` hold. */
        cutBefore: boolean;
        cutAfter: boolean;
        /** False when the saved source does not hold the quote: `quote` is then the writer's words, shown alone. */
        found: boolean;
        page: number | null;
      }
    | { kind: "computed"; detail: string }
    | { kind: "reasoned"; from: { id: string; sentence: string }[] };
}
