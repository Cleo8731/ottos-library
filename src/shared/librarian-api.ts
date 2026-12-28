// The Librarian's part of the bridge between the window and the main process: the first
// run, the course plans and their yes page, the writing progress, and the claims the
// note reader shows. `OttoApi` (api.ts) extends this, so both sides share the types.
import type { ClaimDetail, CoursesView, Depth, NoteClaimsView, NoteLensView, PlanPart } from "./courses.ts";
import type { Background } from "./background.ts";
import type { FirstRunInput, FirstRunState, NewSubject } from "./first-run.ts";
import type { GoalFields } from "./goals.ts";

/** The answer to saving the first run, a new course or what the user wrote: done, or why not in plain words. */
export type CompleteFirstRunResult = { ok: true } | { ok: false; reason: string };

/** The answer to starting a refine: started, or why not in plain words. */
export type RefinePlanResult = { ok: true } | { ok: false; reason: string };

export type ApprovePlanResult = { ok: true } | { ok: false; reason: string };

export interface LibrarianApi {
  getFirstRun(): Promise<FirstRunState>;
  /** Saves the background, the subjects and what the user prepares for in them, and starts planning the courses. */
  completeFirstRun(input: FirstRunInput): Promise<CompleteFirstRunResult>;
  /** What the user wrote on the page Background. */
  getBackground(): Promise<Background>;
  /** Saves it; refused with a plain reason when a box is too long, never cut. */
  setBackground(background: Background): Promise<CompleteFirstRunResult>;
  /**
   * Adds a subject after the first run (Home's "Add a subject") and starts planning its course, or sorting its files first. A subject made from the
   * user's pages needs one taken page first. `prepares` is what the user prepares for in it: each gets a practice schedule once the course's plan is confirmed.
   */
  addSubject(subject: NewSubject, prepares: GoalFields[]): Promise<CompleteFirstRunResult>;
  /** Saves new words on what the user wants from a course; refused with a plain reason when there are none or they are too long. */
  setCoursePurpose(subject: string, words: string): Promise<CompleteFirstRunResult>;
  /** Gives a course a new name; its code and its notes' ids stay. Refused, with the reason, for an empty name, one too long, or one another course has. */
  renameCourse(subject: string, name: string): Promise<CompleteFirstRunResult>;
  /** Each subject's course: its plan to say yes to, or its writing progress. */
  getCourses(): Promise<CoursesView>;
  /** `part` says which plan of the subject: its course (the default), or the plan for pages added later. `keys` are the concepts a change is for: one row, or every row the user has picked. */
  setConceptDepth(subject: string, keys: string[], depth: Depth, part?: PlanPart): Promise<void>;
  setConceptDropped(subject: string, keys: string[], dropped: boolean, part?: PlanPart): Promise<void>;
  /** Drops every concept of a section on the yes page, or puts them all back. */
  setSectionDropped(subject: string, section: string, dropped: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks recommended additions of an imported course; only ticked ones are written. */
  setAdditionTicked(subject: string, keys: string[], ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks a passage of the user's files the planner was unsure about, over what it recommends; only ticked ones are taught. */
  setUnsureTicked(subject: string, key: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks a section's "Studied before" on the yes page, and with it every concept of the section; the yes applies it. */
  setStudiedTicked(subject: string, section: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks "Studied before" of single concepts on the yes page. */
  setConceptStudiedTicked(subject: string, keys: string[], ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks "Studied before" on every section of the plan on the yes page, or unticks them all. */
  setAllStudiedTicked(subject: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Marks a section of a course after its yes as studied before, or takes the mark back (studied.ts). */
  setStudiedBefore(subject: string, section: string, studied: boolean): Promise<void>;
  /** Marks one concept of a course after its yes as studied before, or takes the mark back; its section's other concepts stay as they are. */
  setConceptStudiedBefore(subject: string, key: string, studied: boolean): Promise<CompleteFirstRunResult>;
  /** Sets whether a course made from the user's pages is learned in class, after its yes (in-class.ts). */
  setInClass(subject: string, inClass: boolean): Promise<void>;
  /** Confirm the plan, or say why the proposal still needs attention. */
  approvePlan(subject: string, part?: PlanPart): Promise<ApprovePlanResult>;
  planAgain(subject: string, part?: PlanPart): Promise<void>;
  /** The user has looked at how the course's files are used: it is planned from them. `part` "more": the files that came later are. */
  planFiles(subject: string, part?: PlanPart): Promise<void>;
  /** Clears the line that says pages added to an imported course brought nothing new. */
  dismissMore(subject: string): Promise<void>;
  /**
   * "Refine the plan": the user's words, and the files waiting on the Refine area. Before the yes the
   * planner reworks the plan; after the course's yes it only adds new concepts, for a yes of their own.
   * `part` is the plan on the screen. Says why it cannot start, in plain words, when it cannot.
   */
  refinePlan(subject: string, part: PlanPart, text: string): Promise<RefinePlanResult>;
  /** Tries a refine that did not work out again, with the same words and files. */
  retryRefine(subject: string, part: PlanPart): Promise<void>;
  /** Has the planner go over how deep a written course's ideas go, from what the user wants from it now. The answer is a list to decide on. */
  goOverDepths(subject: string): Promise<RefinePlanResult>;
  /** The user's answer to that list: the concepts, by their keys, whose new depth they take. None leaves every depth as it is. */
  takeDepths(subject: string, keys: string[]): Promise<void>;
  /** Puts away a list that failed, or that found nothing to change. */
  dismissDepths(subject: string): Promise<void>;
  /** Clears the line that says a refine did not work out. */
  dismissRefine(subject: string, part: PlanPart): Promise<void>;
  /** Sends a note that is not ready back for another try. */
  retryNote(subject: string, key: string): Promise<void>;
  retryFailedNotes(subject: string): Promise<void>;
  retryPrerequisites(subject: string, key: string): Promise<void>;
  /** Drops a concept that could not be written. */
  dropNote(subject: string, key: string): Promise<void>;
  /** Writes a note that is not written yet now: it goes to the front of the writing queue, with the notes it builds on. */
  writeNow(subject: string, key: string): Promise<void>;
  /** Writes the next `count` notes of a course that are not written yet, in teaching order, on top of the ones kept ahead. */
  /** `atOnce`: how many notes to write at the same time, a whole number from 1 up. */
  writeMore(subject: string, count: number, atOnce: number): Promise<void>;
  /** Puts the notes Write more now asked for, and that have not started, back as not written yet. */
  putBackMore(subject: string): Promise<void>;
  /** Tries again now instead of waiting out a pause. */
  resumeWriting(): Promise<void>;
  /** The marks that replace a note's claim anchors; null when the note has no claims file. */
  getNoteClaims(id: string): Promise<NoteClaimsView | null>;
  /** The lens of every course that holds a note, for the reader's lines under the note; empty for a note no course holds. */
  getNoteLenses(id: string): Promise<NoteLensView[]>;
  /** What a click on one claim's mark shows. */
  getClaimDetail(id: string, claimId: string): Promise<ClaimDetail | null>;
  /** Calls back when a note has been committed to the Library; returns a function that stops the calls. */
  onNotesChanged(callback: () => void): () => void;
  /** Calls back when the courses' state changed (a plan, a note's progress, a pause). */
  onCoursesChanged(callback: () => void): () => void;
}

export const LIBRARIAN_CHANNELS = {
  getFirstRun: "otto:get-first-run",
  completeFirstRun: "otto:complete-first-run",
  getBackground: "otto:get-background",
  setBackground: "otto:set-background",
  setCoursePurpose: "otto:set-course-purpose",
  addSubject: "otto:add-subject",
  renameCourse: "otto:rename-course",
  getCourses: "otto:get-courses",
  setConceptDepth: "otto:set-concept-depth",
  setConceptDropped: "otto:set-concept-dropped",
  setSectionDropped: "otto:set-section-dropped",
  setAdditionTicked: "otto:set-addition-ticked",
  setUnsureTicked: "otto:set-unsure-ticked",
  setStudiedTicked: "otto:set-studied-ticked",
  setConceptStudiedTicked: "otto:set-concept-studied-ticked",
  setAllStudiedTicked: "otto:set-all-studied-ticked",
  setStudiedBefore: "otto:set-studied-before",
  setConceptStudiedBefore: "otto:set-concept-studied-before",
  setInClass: "otto:set-in-class",
  dismissMore: "otto:dismiss-more",
  refinePlan: "otto:refine-plan",
  retryRefine: "otto:retry-refine",
  dismissRefine: "otto:dismiss-refine",
  goOverDepths: "otto:go-over-depths",
  takeDepths: "otto:take-depths",
  dismissDepths: "otto:dismiss-depths",
  approvePlan: "otto:approve-plan",
  planAgain: "otto:plan-again",
  planFiles: "otto:plan-files",
  retryNote: "otto:retry-note",
  retryFailedNotes: "otto:retry-failed-notes",
  retryPrerequisites: "otto:retry-prerequisites",
  dropNote: "otto:drop-note",
  writeNow: "otto:write-now",
  writeMore: "otto:write-more",
  putBackMore: "otto:put-back-more",
  resumeWriting: "otto:resume-writing",
  getNoteClaims: "otto:get-note-claims",
  getClaimDetail: "otto:get-claim-detail",
  getNoteLenses: "otto:get-note-lenses",
  /** Sent from the main process to the window. */
  notesChanged: "otto:notes-changed",
  coursesChanged: "otto:courses-changed",
} as const;
