// Materials (milestone 5b, step 4): one list of what each course is built from. A course's files, the web pages the app saved
// for its notes and its practice sites are all listed in one place, and each file records what the app may do with what is in
// it, for that course. This is what the window and the main process agree on.

/**
 * What the app may do with what is in a file, for one course. A file may have several of these: a lecture with exercises is
 * taught from and gives problems. A file with none of them is "not used".
 *   teach      it sets what the course covers, and notes are written from it
 *   gaps       it only adds to the ideas the other files teach, and never decides what the course contains
 *   problems   its problems go into Practice's bank
 *   solutions  it holds the solutions of problems (its own, or another file's)
 *   needed     a problem cannot be done without it: a data set, starter code, a recording
 *   marking    it says how answers are marked
 *   facts      it holds facts about the course itself: its topics, their order, dates, exams
 */
export const MATERIAL_USES = ["teach", "gaps", "problems", "solutions", "needed", "marking", "facts"] as const;
export type MaterialUse = (typeof MATERIAL_USES)[number];

export function isMaterialUse(value: unknown): value is MaterialUse {
  return typeof value === "string" && (MATERIAL_USES as readonly string[]).includes(value);
}

/** A use's short name, as a column's head and a row's words, and the one line that explains it. */
export const USE_WORDS: Record<MaterialUse, { name: string; tip: string }> = {
  teach: { name: "Teach from it", tip: "It sets what the course covers, and notes are written from it." },
  gaps: { name: "Extra reading", tip: "It only adds to the ideas your other files teach. An idea that only it has is offered as a suggestion." },
  problems: { name: "Problems", tip: "Its problems go into Practice." },
  solutions: { name: "Solutions", tip: "It holds the solutions of problems. Notes and lessons are never written from it." },
  needed: { name: "Needed for a problem", tip: "A problem cannot be done without it: a data set, starter code or a recording." },
  marking: { name: "Marking guide", tip: "It says how answers are marked. Notes and lessons are never written from it." },
  facts: { name: "Course facts", tip: "It holds facts about the course itself: its topics, their order, dates and exams." },
};

/** Who chose a file's uses: the app proposed them, or the user set them. Null while the file is not sorted yet. */
export type SortedBy = "app" | "user";

/**
 * The learner's word on one point of a file's uses, kept apart from the uses a model proposes: the file sets what the course covers
 * (teach), or it only fills gaps (gaps). The form that makes a course asks it of a whole book given beside other files.
 */
export type MaterialRole = Extract<MaterialUse, "teach" | "gaps">;
export const MATERIAL_ROLES: readonly MaterialRole[] = ["teach", "gaps"];

export function isMaterialRole(value: unknown): value is MaterialRole {
  return value === "teach" || value === "gaps";
}

/** The role that a list of uses says: teach, gaps, or null when it has neither. */
export function roleOfUses(uses: readonly MaterialUse[]): MaterialRole | null {
  return uses.includes("teach") ? "teach" : uses.includes("gaps") ? "gaps" : null;
}

/**
 * The least saved text of a whole book, in characters. It only decides whether the form that makes a course asks what the file is
 * for; it cuts nothing. Measured on 180 files of three real courses (2026-12-21): the smallest book had 610,446 characters and the
 * longest other file 76,698.
 */
export const BOOK_CHARS = 250_000;

/** True for a file whose saved text is as long as a whole book. */
export const isWholeBook = (record: { textLength: number }): boolean => record.textLength >= BOOK_CHARS;

/** The uses the planners and writers go by for a file whose uses nobody has chosen yet: it is read as course material, as every file was before uses existed. */
export const UNSORTED_USES: readonly MaterialUse[] = ["teach"];

/**
 * Who is reading: a writer of notes or lessons, a planner of the course, the reader that takes problems out of a file, or the
 * sorter, which proposes a file's uses and so reads every file of the course.
 */
export type MaterialReader = "writer" | "planner" | "problems" | "sorter";

/**
 * Whether a file with these uses may be read by this reader. A writer of notes or lessons reads only what teaches or fills gaps, so
 * it never reads a file marked as solutions, a marking guide or not used. A planner also reads the course's facts. The problem reader
 * reads what holds problems or their solutions.
 */
export function mayRead(uses: readonly MaterialUse[], reader: MaterialReader): boolean {
  const has = (use: MaterialUse): boolean => uses.includes(use);
  if (reader === "sorter") return true;
  if (reader === "writer") return has("teach") || has("gaps");
  if (reader === "planner") return has("teach") || has("gaps") || has("facts");
  return has("problems") || has("solutions") || has("marking");
}

/** What a model said of one file: the app's proposal, which the user corrects. */
export interface SortedFile {
  /** The saved source's id. */
  source: string;
  /** What the file is, in free words: "Lecture slides, week 3". */
  kind: string;
  uses: MaterialUse[];
}

// ---- What the Materials page shows ---------------------------------------------------------------------------------------

/** A file of a zip or folder that was not taken, by its path there, with the reason as a few plain words. */
export interface LeftOutFile {
  path: string;
  reason: string;
}

/** Where reading a file for its problems stands. */
export type ProblemRead =
  /** The course has no confirmed plan yet, so there are no skills to sort problems by: the file is read after the yes. */
  | { state: "after-yes" }
  /** The user switched Practice off for this course, so its files are not read for problems. */
  | { state: "off" }
  | { state: "waiting" }
  /** Being read. A long file is read in parts: the part being read and how many there are; null for a file read in one call. */
  | { state: "reading"; part: { at: number; of: number } | null }
  | { state: "read" }
  /** The read did not work out: why, in one sentence. */
  | { state: "failed"; reason: string };

/** One of the learner's own files in a course. */
export interface MaterialFile {
  /** The saved source's id, for example yours-04. */
  id: string;
  /** The name the file had when it was given. */
  name: string;
  /** Where it was inside its zip or folder; null for a file given alone. */
  path: string | null;
  /** What the file is, in free words a model wrote ("Lecture slides, week 3"); empty when nobody has said. */
  kind: string;
  uses: MaterialUse[];
  /** Who chose the uses; null while the file is not sorted yet. */
  sortedBy: SortedBy | null;
  /** True for a file the app keeps as it is and cannot read (a recording, a data set in a format of its own). */
  unread: boolean;
  /** How many of the course's notes cite the file. */
  notes: number;
  /** How many problems of Practice's bank were read from it. */
  problems: number;
  /** Where reading it for problems stands; null for a file that is not read for problems. */
  read: ProblemRead | null;
  /** The row of the file in Practice's sources, when it has one: reading it again names it. */
  practiceRow: number | null;
  /** The file this one looks like a changed copy of, while the user has not said whether it is a new version; else null. */
  copyOf: { id: string; name: string; takenAt: string } | null;
  /** The name of the newer version that replaced this file, when the user said one does; else null. */
  replacedBy: string | null;
  /** True while a call is sorting the file. */
  sorting: boolean;
  /** True while nothing has used the file, so it can still be taken out of the course. */
  removable: boolean;
  /** The zip or folder it came in (a MaterialIntake's id), or null. */
  intake: number | null;
  /** When it was given, ISO 8601. */
  takenAt: string;
}

/** What became of a zip or folder given to a course, or of a file given alone that could not be read. */
export interface MaterialIntake {
  id: number;
  name: string;
  what: "file" | "zip" | "folder";
  /** Files taken that the course did not have. */
  taken: number;
  /** Files the course had already. */
  already: number;
  /** Files that could not be read, each with the reason. */
  failed: { name: string; reason: string }[];
  /** Files of a zip or folder the app does not read. */
  leftOut: LeftOutFile[];
  /** What went wrong while a zip or folder was opened. */
  notes: string[];
  /** True when the app knows where the thing is on the computer, so it can try it again. */
  canRetry: boolean;
  at: string;
}

/** A file being taken in now: it waits its turn, or is being read. */
export interface MaterialTaking {
  id: number;
  name: string;
  /** "Waiting", "Reading page 3 of 40", "Opening the zip". */
  state: string;
}

/** A web page the app saved for the course's notes. */
export interface MaterialPage {
  id: string;
  title: string;
  /** The short name notes cite it by. */
  short: string;
  url: string;
  /** How many of the course's notes cite it. */
  notes: number;
}

/** A practice site or a link: where Practice finds problems on the web. */
export interface MaterialSite {
  id: number;
  title: string;
  url: string;
  /** True for a link the learner gave; false for a site the app found. */
  yours: boolean;
  /** How many problems of Practice's bank came from it. */
  problems: number;
}

/** A kept solution whose problem is not clear: the user says whether it answers this problem. */
export interface SolutionAsk {
  id: number;
  /** The file of solutions, by name. */
  fromFile: string;
  /** The solution's own number or name in its file; empty when it has none. */
  label: string;
  solution: string;
  /** The problem it may answer. */
  problem: { title: string; where: string; statement: string };
}

/** What extra reading adds to one written note of the course (core/librarian/note-additions.ts). */
export interface MaterialAddition {
  id: number;
  noteId: string;
  noteTitle: string;
  /** "coming": the app is to write it. "struck": the user left it out or took it out. */
  state: "added" | "coming" | "failed" | "struck";
  /** True while a call is writing it. */
  writing: boolean;
  /** One sentence: what the note has now, or is to get. */
  words: string;
  /** The files it comes from, by name. */
  files: string[];
  /** The first new claim in the note, where the note opens; null when the addition is not in it. */
  claim: string | null;
  /** Why it could not be added. */
  problem: string | null;
  /** In its note, and not seen on the list yet. */
  fresh: boolean;
}

export interface MaterialsView {
  subject: string;
  /** The course's name. */
  name: string;
  files: MaterialFile[];
  intakes: MaterialIntake[];
  taking: MaterialTaking[];
  pages: MaterialPage[];
  sites: MaterialSite[];
  /** True while a call is sorting files of the course. */
  sorting: boolean;
  /** Why the last sorting did not work out, until the next one starts; null otherwise. */
  sortProblem: string | null;
  solutionAsks: SolutionAsk[];
  /** What the course's extra reading adds to its written notes, in the order it was found. */
  additions: MaterialAddition[];
}

/** What a course's materials wait for, as its banners count it (course-needs.ts). */
export interface MaterialNeeds {
  /** Files that look like a changed copy of another: the user says whether each is a new version. */
  copies: number;
  /** Kept solutions whose problem is not clear: the user says whether each answers the problem named. */
  solutions: number;
  /** Files the app could not read when they were given; a zip or folder that could not be opened counts as one. */
  failedFiles: number;
  /** How many of those files can be given again from their original location. */
  retryableFiles: number;
  /** Files whose read for problems did not work out. */
  failedReads: number;
  /** True while a call is sorting files of the course. */
  sorting: boolean;
  /** Files nobody has sorted yet, when no call is sorting them now. */
  unsorted: number;
  /** Why the last sorting did not work out; null when it did, or none ran. */
  sortProblem: string | null;
  /** The notes that extra reading was added to and that the user has not seen on the list yet. */
  additions: number;
  /** The additions that could not be written. */
  failedAdditions: number;
}

/** A course whose materials wait for nothing. */
export const NO_MATERIAL_NEEDS: MaterialNeeds = { copies: 0, solutions: 0, failedFiles: 0, retryableFiles: 0, failedReads: 0, sorting: false, unsorted: 0, sortProblem: null, additions: 0, failedAdditions: 0 };

/** Each refused file counts once. A failure of the whole folder or zip counts once too. */
export function intakeFailures(refused: readonly unknown[], notes: readonly string[]): number {
  return refused.length || (notes.length > 0 ? 1 : 0);
}

/** What taking uses away from a file touches. Nothing here is undone by the change: notes and attempts stay. */
export interface UsesTouch {
  /** Notes that cite the file, when it would no longer be read by writers of notes. */
  notes: number;
  /** Problems of the bank read from the file, when it would no longer give problems. */
  problems: number;
  /** True when the file is picked for the next refine and would no longer be read by a planner. */
  refine: boolean;
}

export type MaterialsResult = { ok: true } | { ok: false; reason: string };

/** What the user says of a file that looks like a changed copy of another: it replaces that one, or both are kept. */
export type CopyAnswer = "version" | "both";

/** The Materials part of the bridge between the window and the main process. `OttoApi` extends this. */
export interface MaterialsApi {
  /** A course's materials; null when there is no such course. */
  getMaterials(subject: string): Promise<MaterialsView | null>;
  /** Gives these files, zips and folders (by their paths on the computer) to a course. Returns at once; progress comes through `onMaterialsChanged`. */
  giveFiles(subject: string, paths: string[]): Promise<void>;
  /** What setting a file's uses to these would touch, so the window can say so before the user confirms. */
  usesTouch(subject: string, sourceId: string, uses: MaterialUse[]): Promise<UsesTouch>;
  /** The user's own choice of a file's uses. */
  setMaterialUses(subject: string, sourceId: string, uses: MaterialUse[]): Promise<MaterialsResult>;
  /** What a whole book is for, said on the form that makes a course, before the course is planned: teach from it, or extra reading. */
  setBookRole(subject: string, sourceId: string, role: MaterialRole): Promise<MaterialsResult>;
  /** Sorts the course's files that nobody has sorted yet, in one call. */
  sortMaterials(subject: string): Promise<MaterialsResult>;
  /** Sorts every file the user has not set by hand anew, while the course waits for their look at its files. */
  sortMaterialsAgain(subject: string): Promise<MaterialsResult>;
  answerCopy(subject: string, sourceId: string, answer: CopyAnswer): Promise<MaterialsResult>;
  /** Whether a kept solution answers the problem the app thinks it does. */
  answerSolution(subject: string, id: number, answers: boolean): Promise<MaterialsResult>;
  /** Gives a zip, a folder or a file again from where it was on the computer. */
  retryIntake(subject: string, id: number): Promise<MaterialsResult>;
  retryFailedIntakes(subject: string): Promise<MaterialsResult>;
  /** Takes a line about a file that could not be read off the list. */
  dismissIntake(subject: string, id: number): Promise<void>;
  /** Takes a file out of a course, while nothing has used it. */
  removeMaterial(subject: string, sourceId: string): Promise<MaterialsResult>;
  /** Shows a file, as it was given, in the computer's file manager. */
  showMaterial(subject: string, sourceId: string): Promise<void>;
  /** Picks a file of the course for its next refine, or takes it off again. */
  setRefinePick(subject: string, sourceId: string, picked: boolean): Promise<void>;
  /** Leaves out what extra reading would add to a note, or takes it out of the note again. */
  strikeAddition(subject: string, id: number): Promise<MaterialsResult>;
  /** Puts back an addition that was taken out, or tries one that failed again. */
  addAgain(subject: string, id: number): Promise<MaterialsResult>;
  /** The list of additions is on the user's screen. */
  additionsSeen(subject: string): Promise<void>;
  /** Calls back when a course's materials change; returns a function that stops the calls. */
  onMaterialsChanged(callback: () => void): () => void;
}

export const MATERIALS_CHANNELS = {
  getMaterials: "otto:get-materials",
  giveFiles: "otto:give-files",
  usesTouch: "otto:uses-touch",
  setMaterialUses: "otto:set-material-uses",
  setBookRole: "otto:set-book-role",
  sortMaterials: "otto:sort-materials",
  sortMaterialsAgain: "otto:sort-materials-again",
  answerCopy: "otto:answer-copy",
  answerSolution: "otto:answer-solution",
  retryIntake: "otto:retry-intake",
  retryFailedIntakes: "otto:retry-failed-intakes",
  dismissIntake: "otto:dismiss-intake",
  removeMaterial: "otto:remove-material",
  showMaterial: "otto:show-material",
  setRefinePick: "otto:set-refine-pick",
  strikeAddition: "otto:strike-addition",
  addAgain: "otto:add-again",
  additionsSeen: "otto:additions-seen",
  /** Sent from the main process to the window. */
  materialsChanged: "otto:materials-changed",
} as const;
