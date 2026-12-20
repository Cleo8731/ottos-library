// The Librarian's part of the bridge between the window and the main process: the first
// run, the course plans and their yes page, the writing progress, and the claims the
// note reader shows. `OttoApi` (api.ts) extends this, so both sides share the types.
import type { ClaimDetail, CoursesView, Depth, NoteClaimsView, NoteLensView, PlanPart } from "./courses.ts";
import type { FirstRunInput, FirstRunState, NewSubject, SavedPage, SubjectGoals } from "./first-run.ts";

/** The answer to saving the first run, or to adding a subject: done, or why not in plain words. */
export type CompleteFirstRunResult = { ok: true } | { ok: false; reason: string };

/** The answer to starting a refine: started, or why not in plain words. */
export type RefinePlanResult = { ok: true } | { ok: false; reason: string };

export type ApprovePlanResult = { ok: true } | { ok: false; reason: string };

export interface LibrarianApi {
  getFirstRun(): Promise<FirstRunState>;
  /** The user's own pages already saved for each of the given subject codes (kept across a restart), for the screens that add a subject. */
  getSavedPages(codes: string[]): Promise<Record<string, SavedPage[]>>;
  /** Saves About me, the goals and the subjects, and starts planning the courses. */
  completeFirstRun(input: FirstRunInput): Promise<CompleteFirstRunResult>;
  /** The user's About me as saved (Settings > About you). */
  getAboutMe(): Promise<string>;
  /** Saves new words for About me; refused with a plain reason when they are too long, never cut. */
  setAboutMe(text: string): Promise<CompleteFirstRunResult>;
  /**
   * Adds a subject after the first run (Home's "Add a subject") and starts planning its course. A subject made from the
   * user's pages needs one taken page first. `goals` are the goals it serves (RD-53); a goal made with "New goal" is saved only with the subject.
   */
  addSubject(subject: NewSubject, goals: SubjectGoals): Promise<CompleteFirstRunResult>;
  /** Gives a course a new name; its code and its notes' ids stay. Refused, with the reason, for an empty name, one too long, or one another course has. */
  renameCourse(subject: string, name: string): Promise<CompleteFirstRunResult>;
  /** Each subject's course: its plan to say yes to, or its writing progress. */
  getCourses(): Promise<CoursesView>;
  /** `part` says which plan of the subject: its course (the default), or the plan for pages added later. */
  setConceptDepth(subject: string, key: string, depth: Depth, part?: PlanPart): Promise<void>;
  setConceptDropped(subject: string, key: string, dropped: boolean, part?: PlanPart): Promise<void>;
  /** Drops every concept of a section on the yes page, or puts them all back. */
  setSectionDropped(subject: string, section: string, dropped: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks a recommended addition of an imported course; only ticked ones are written. */
  setAdditionTicked(subject: string, key: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks a passage of the user's files the planner was unsure about; only ticked ones are taught. */
  setUnsureTicked(subject: string, key: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks the split of a general concept on the yes page (SN-8). */
  setSplit(subject: string, key: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks a section's "Studied before" on the yes page, and with it every concept of the section; the yes applies it. */
  setStudiedTicked(subject: string, section: string, ticked: boolean, part?: PlanPart): Promise<void>;
  /** Ticks or unticks one concept's "Studied before" on the yes page. */
  setConceptStudiedTicked(subject: string, key: string, ticked: boolean, part?: PlanPart): Promise<void>;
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
  /** Refine a waiting proposal against the notes added to the Library since it was planned. */
  comparePlan(subject: string, part: PlanPart): Promise<RefinePlanResult>;
  planAgain(subject: string, part?: PlanPart): Promise<void>;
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
  /** Clears the line that says a refine did not work out. */
  dismissRefine(subject: string, part: PlanPart): Promise<void>;
  /** Sends a note that is not ready back for another try. */
  retryNote(subject: string, key: string): Promise<void>;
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
  getAboutMe: "otto:get-about-me",
  setAboutMe: "otto:set-about-me",
  addSubject: "otto:add-subject",
  renameCourse: "otto:rename-course",
  getSavedPages: "otto:get-saved-pages",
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
  approvePlan: "otto:approve-plan",
  comparePlan: "otto:compare-plan",
  planAgain: "otto:plan-again",
  retryNote: "otto:retry-note",
  dropNote: "otto:drop-note",
  writeNow: "otto:write-now",
  writeMore: "otto:write-more",
  putBackMore: "otto:put-back-more",
  resumeWriting: "otto:resume-writing",
  getNoteClaims: "otto:get-note-claims",
  getClaimDetail: "otto:get-claim-detail",
  getNoteLenses: "otto:get-note-lenses",
  setSplit: "otto:set-split",
  /** Sent from the main process to the window. */
  notesChanged: "otto:notes-changed",
  coursesChanged: "otto:courses-changed",
} as const;
