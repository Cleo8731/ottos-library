// Doing a Practice item, as the window sees it (milestone 3, PD-24, PD-25, PD-28): the item screen for an outside item, the report back,
// the judge's result and the result screen. The words the core and the window share live here, so a change shows as a type error on both
// sides. Nothing here touches the disk or a model.
import type { AnswerEditor, AnswerRecord } from "./answer-record.ts";
import type { Byline } from "./byline.ts";
import type { InkDoc } from "./ink.ts";
import type { PartSet } from "./part-sets.ts";
import type { ContestView, ConversationOffer } from "./practice-conversation.ts";
import type { Workspace } from "./practice.ts";

/** Who wrote a model's text and when (R14): the same shape as the call layer's author tag. */
export interface Author {
  model: string;
  effort: string;
  at: string;
}

// ---- What the user reports (PD-25) ---------------------------------------------------------------------

/** The four outcomes of an outside item; each counts as PD-25 says. */
export const REPORT_OUTCOMES = ["site_pass", "after_solution", "not_solved", "done"] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

export const REPORT_OUTCOME_LABEL: Record<ReportOutcome, string> = {
  site_pass: "Passed the site's check",
  after_solution: "Passed after looking at the solution",
  not_solved: "Not solved",
  done: "Done (the site has no check)",
};

/**
 * One line under each outcome on the report screen: how it counts. "Passed the site's check" says what the model reads: the code of a coding
 * problem, or the work of any other (a language, a science).
 */
export const reportOutcomeHelp = (outcome: ReportOutcome, codeAnswer: boolean): string => {
  switch (outcome) {
    case "site_pass":
      return codeAnswer ? "The site accepted your work. A model reads your code for its approach." : "The site accepted your answer. A model reads it to check you understood the idea.";
    case "after_solution":
      return "You could not solve it alone, so this counts as not yet.";
    case "not_solved":
      return "This counts as not yet.";
    case "done":
      return "A model reads your work if you give it; with none, nothing counts and the next problem follows.";
  }
};

/** The words of the report form that depend on whether the outside problem's answer is code (`answersWithCode`). */
export interface ReportWorkWords {
  /** The label of the box for the answer, once something is in it or nothing was asked for yet. */
  label: string;
  /** The label of that box when "Passed the site's check" has no work to read yet. */
  askedLabel: string;
  placeholder: string;
  /** What the form says after a report with nothing to read, in front of its "skip the check" button. */
  nothingPasted: string;
  /** The "skip the check" button. */
  skip: string;
  /** The same choice inside a sentence addressed to the user ("Paste it on the left, or …"). */
  skipInSentence: string;
  /** What the core refuses a "Passed the site's check" report with, when it holds nothing to read and the check was not skipped. */
  refusal: string;
}

export const REPORT_WORK_WORDS: { code: ReportWorkWords; answer: ReportWorkWords } = {
  code: {
    label: "Your code",
    askedLabel: "Paste your code so the approach can be checked",
    placeholder: "Paste the code you submitted.",
    nothingPasted: "Nothing is pasted yet. Paste your code or a screenshot of it, or",
    skip: "Skip the approach check",
    skipInSentence: "skip the approach check",
    refusal: "Paste your code so the approach can be checked, or skip the approach check.",
  },
  answer: {
    label: "Your answer",
    askedLabel: "Type or paste your answer so it can be checked",
    placeholder: "Type or paste the answer you gave on the site.",
    nothingPasted: "Nothing is given yet. Type your answer or add a screenshot, or",
    skip: "Don't check my answer",
    skipInSentence: "don't have your answer checked",
    refusal: "Type your answer or add a screenshot so it can be checked, or choose not to have it checked.",
  },
};

/** The report form's words for an outside item whose answer is code (`true`) or something else. */
export const reportWorkWords = (codeAnswer: boolean): ReportWorkWords => (codeAnswer ? REPORT_WORK_WORDS.code : REPORT_WORK_WORDS.answer);

// ---- What the item screen keeps (practice_work) ----------------------------------------------------------

/** One hint the user asked for. `kind` "nudge" is the first nudge ("No idea where to start"), "stuck" a hint aimed at what the user wrote. */
export interface HintRecord {
  kind: "stuck" | "nudge";
  /** What the user wrote in "Where are you stuck?"; empty for a nudge. */
  stuck: string;
  text: string;
  at: string;
  /** Who wrote it (R14); null for a nudge the item writer wrote ahead. */
  author: Author | null;
}

/** A screenshot, a photo, a handwritten page or another file saved with the item. */
export interface ImageView {
  id: number;
  name: string;
  /** Set (counted from 1) for a picture made from a handwritten page; absent for a photo, a screenshot or a file the user added. */
  page?: number;
  /** Set for the picture of a final answer drawn on the pad. */
  answer?: true;
  /** Set for a file that is not a picture (the window shows its name, not a thumbnail): a PDF, a workbook, a deck or a text file. */
  kind?: "pdf" | "sheet" | "slides" | "text";
}

export interface WorkView {
  /** Seconds with the item open, which the timer counts up from. */
  seconds: number;
  studied: boolean;
  hints: HintRecord[];
  /** The user's code or work, pasted. For an item that asks for a final answer, this is the work shown (the final answer is `finalAnswer`). */
  code: string;
  /** The final answer an item with an answer key asks for, compared alone with the key; it may hold several lines. Empty when none is given. */
  finalAnswer: string;
  /** The final answer's parts, for an item whose answer box is one of the app's own (answer-record.ts); null for the plain box or before any. */
  finalRecord: AnswerRecord | null;
  /** The site's result pasted, and the user's own words. */
  words: string;
  /** Photos and screenshots the user added, and the pictures of the handwritten pages (those have `page`). */
  images: ImageView[];
  /** What the user wrote by hand on the item's pages; null when nothing is saved. */
  ink: InkDoc | null;
  outcome: ReportOutcome | null;
  minutes: number | null;
  skipCheck: boolean;
  /** The report was handed in; the judge may not have run yet. */
  reported: boolean;
  /** Why the judge did not run, in plain words. */
  judgeFailure: string | null;
  /** Finish was pressed on a sketch kept on paper: the reference is shown and the key points are being ticked (PD-27). */
  revealed: boolean;
  /** The key points ticked in the reveal, as numbers counted from 0. */
  ticks: number[];
}

/** The heading of a problem on a disguised or mixed rung, whose skill's name it must not show. */
export const HIDDEN_SKILL_TITLE = "Practice problem";

/** Where a skill's note can be read beside the item: the skill's own, or the notes of the skills a capstone needs. */
export interface StudyNote {
  id: string;
  title: string;
}

/** Everything the item screen shows and keeps. */
export interface ItemScreen {
  entryId: number;
  itemId: number;
  subject: string;
  title: string;
  phase: "new" | "climbing" | "mastered";
  rung: number;
  rungCount: number;
  workspace: Workspace;
  /** For an outside item: whether the answer the user reports is code. False for words, numbers or a worked answer; true for an item that does not say. */
  codeAnswer: boolean;
  /** Where the item is done, in words: "on Khan Academy". */
  where: string | null;
  minutes: number | null;
  /** An outside problem's name and address. */
  name: string | null;
  url: string | null;
  /** The problem as the user reads it; null for an outside problem whose statement is not pasted yet. */
  statement: string | null;
  /** Where the problem came from when it is or models a problem of the user's own files: `from "Exam 2024", page 3`. Absent otherwise. */
  source?: string | null;
  /** A picture of the page that holds the problem's figure is kept; the window asks for it with `getPracticeFigure`. */
  hasFigure?: boolean;
  /** The statement was copied word for word from a PDF: it is plain text, and the window shows its signs as they are. */
  plainStatement?: boolean;
  /** The item has a first nudge written, so "No idea where to start" shows it at once with no call. */
  hasNudge: boolean;
  /** The code box's language, by its id; null for any other item. */
  language: string | null;
  /** What the example tests of a code item check, one line each. */
  exampleTests: string[];
  /** For an item done in the code box: what the box shows and does; null for any other item (PD-26). */
  codeBox: CodeBoxView | null;
  studyNotes: StudyNote[];
  /** A design problem done on paper: besides a verdict from typed work or a photo, the user may press Finish and tick the reference's key points themselves (PD-5 check 5, PD-27). */
  offersTicks: boolean;
  /** The item has an answer key and is answered in the app: the screen has a Final answer tab beside the work's tabs, and the work is "show your work". */
  asksFinalAnswer: boolean;
  /** An item that asks for a final answer is also marked on how the learner got there (its checks include the judge), so showing the work is needed, not optional. */
  marksWork: boolean;
  /** How to answer (the answer's parts, its form and requirements, and how to type it), shown in a box of its own under the problem; null when nothing needs saying. */
  handIn: string | null;
  /** An example for the empty final answer box, separate from the learner's work. */
  answerExample: string | null;
  /** The box the final answer is given in, with what the problem gives it; null for the plain box of several lines, and for an item that asks for no final answer. */
  answerEditor: AnswerEditor | null;
  /** The groups of the Symbols picker this problem's learner needs, shown first; empty when the usual order serves. */
  symbols: string[];
  /** The set of parts the drawing pad offers for this problem (a circuit's symbols); null when it offers none. */
  partSet: PartSet | null;
  /** For an item that marks the method: the part of the work to show; null when the item asks for none, or names none (an older item). */
  showWork: string | null;
  /** The reference design and its key points, only once Finish was pressed; never sent before, so it cannot be read early. */
  reveal: Reveal | null;
  work: WorkView;
}

/** What the code box shows of its item. Never the test program, the hidden tests or the reference solution. */
export interface CodeBoxView {
  languageName: string;
  /** True when the item has tests to run (Run and Submit run them); false for an item with no tests, whose code a model reads. */
  tests: boolean;
  /** The small files the code may read, shown to the user. */
  dataFiles: { name: string; content: string }[];
  /** How many spaces the Tab key inserts. */
  indent: number;
}

/** One test as the window shows it. A hidden test shows what kind of case it is and whether it passed, never its input, expected value or result. */
export interface TestView {
  id: string;
  name: string;
  hidden: boolean;
  /** The test program printed a line for it. */
  reported: boolean;
  passed: boolean;
  expected: string | null;
  got: string | null;
}

/** What one run of the tests found, as the window shows it. */
export interface TestsView {
  scope: "examples" | "all";
  tests: TestView[];
  /** How many of the tests passed. */
  passedCount: number;
  /** What the user's own code printed, apart from the tests' lines. */
  userOutput: string;
  /** What was printed to the error stream: compiler messages, an exception's text. */
  errorOutput: string;
  /** What went wrong besides a failed test, in plain words; null when nothing did. */
  problem: string | null;
  allPassed: boolean;
  durationMs: number;
}

/** Whether the code box can run code now, and if not why. */
export type CodeBoxStatus =
  | { ready: true }
  | { ready: false; reason: "docker_missing" | "docker_stopped" | "no_container"; /** The plain sentence the screen says. */ text: string };

export type RunTestsResult = { ok: true; run: TestsView } | { ok: false; reason: string; box?: CodeBoxStatus };

/** What the reveal shows (PD-27): the reference design, and its key points to tick. */
export interface Reveal {
  reference: string;
  /** Who wrote the reference and when; null when nothing is recorded. */
  byline: Byline | null;
  keyPoints: string[];
}

export type RevealResult = { ok: true; reveal: Reveal } | { ok: false; reason: string };

export type OpenItemResult = { ok: true; item: ItemScreen } | { ok: false; reason: string };

/** What the user typed or chose on the item screen, saved as they go. Each field that is present replaces the saved one. */
export interface WorkPatch {
  seconds?: number;
  code?: string;
  words?: string;
  /** The final answer, for an item that asks for one. */
  finalAnswer?: string;
  /** The final answer's parts, for an item whose answer box is one of the app's own; the text is made from them where they are kept. */
  finalRecord?: AnswerRecord;
  /** The handwriting of every page; null takes it all off. */
  ink?: InkDoc | null;
  outcome?: ReportOutcome | null;
  minutes?: number | null;
  skipCheck?: boolean;
}

export type PracticeOk = { ok: true } | { ok: false; reason: string };

export type HintResult = { ok: true; hint: HintRecord } | { ok: false; reason: string };

/** "Report back" handed in, or the judge tried again. `attemptId` is set once the item is finished. */
export type ReportResult = { ok: true; attemptId: number } | { ok: false; reason: string; /** The report is saved; only the judge did not run. */ saved: boolean };

export type AddImageResult = { ok: true; images: ImageView[] } | { ok: false; reason: string };

// ---- The result screen (PD-28) ----------------------------------------------------------------------------------

/** One key point with whether the work covered it, and the judge's reason. */
export interface PointView {
  text: string;
  covered: boolean;
  why: string;
}

export interface CostView {
  time: string;
  space: string;
}

/** The judge's answer as the attempt keeps it (practice_attempts.judge). */
export interface JudgeRecord {
  points: PointView[];
  reasons: string;
  /** The cost of the user's approach as the judge reads it; null when it cannot say or the item has no costs. */
  yours: CostView | null;
  /** The user's approach is slower than the reference's: the item is not a pass yet, whatever the score. Never true for an item with no costs, where speed is not part of the skill. */
  slower: boolean;
  /** The skills the judge named as used badly (PD-39); only a capstone's work names any. Absent in a record kept before slice 2. */
  weak?: WeakNaming[];
  /** For work with handwritten pages: what the judge read from them, written out before it judged, so a misread can be caught. Absent when the work had no handwritten page. */
  read?: string;
  /** The judge's decision on a final answer code could not settle alone (fair judging): absent when code settled it, or the item asks for none. */
  final?: { verdict: "right" | "wrong"; readAs: string; why: string };
  /** Present only when the judge found the final answer wrong: one to three plain sentences on where the work went wrong, or, with no wrong step to name, what is wrong with the answer. */
  wentWrong?: string;
  author: Author | null;
  callId: number | null;
}

/** A skill the judge named as used badly, from the list of the subject's Practice entries it was given (PD-39). */
export interface WeakNaming {
  /** The entry's key, which code checked against the list. */
  key: string;
  /** The rung the work went wrong at, from 1: the one "Back to rung N" offers for a mastered skill. */
  rung: number;
  why: string;
}

/** Whether the result screen has the reference solution, and if not what it needs. */
export type ReferenceState =
  /** The reference is there (written ahead, or by the judge). */
  | "have"
  /** A pasted problem with no reference yet: one call writes it. */
  | "can_write"
  /** A pasted problem whose statement was never pasted: it cannot be written until the user pastes it. */
  | "needs_statement";

export interface ResultView {
  attemptId: number;
  itemId: number;
  entryId: number;
  subject: string;
  title: string;
  /** What the user did: passed, did not, gave up, or reported something that counts for nothing. */
  outcome: "pass" | "miss" | "gave_up" | "nothing";
  countedAs: "pass" | "assisted" | "study" | "miss" | "nothing";
  /** The heading: "Passed", "Not yet", "You gave up on this one". */
  headline: string;
  /** One line on how it counts, or null. */
  detail: string | null;
  reported: ReportOutcome | null;
  /** The share of key points the work covered, 0 to 1; null when no judge scored it. */
  score: number | null;
  points: PointView[];
  reasons: string | null;
  /** The reference's cost, and the user's where the judge gave it. */
  costs: { reference: CostView | null; yours: CostView | null; slower: boolean } | null;
  /** The user's approach is slower: the reference stays behind a button so the user is told a faster approach exists, not what it is (M29.3). */
  hideReference: boolean;
  /** What the item's key rests on (PD-18), in words. */
  basis: string;
  /** Where the problem came from when it is or models a problem of the user's own files. Absent otherwise. */
  source?: string | null;
  /** Whether the problem is served as itself or the item is a new problem modelled on it; with `source`. */
  sourceAs?: "itself" | "model";
  /** A picture of the page that holds the problem's figure is kept; the window asks for it with `getPracticeFigure`. */
  hasFigure?: boolean;
  referenceBy: "source" | "app" | null;
  /** Who wrote the reference solution and when, for the line under its title; null when nothing true can be said. */
  referenceByline: Byline | null;
  reference: string | null;
  keyPoints: string[];
  referenceState: ReferenceState;
  /** A code box item whose code was only read by the judge and not run (an item with no tests). */
  codeRead: boolean;
  /** For a code box item whose tests were run: the result of every test (a hidden test shows only its kind of case); null otherwise. */
  tests: TestsView | null;
  /** The item's answer key, shown with the reference; null when it has none. */
  answerKey: string[] | null;
  /** Whether the user's answer counted as right: it matched the key by code, or the judge found it right; null when the item has no key or the key was not used. */
  keyMatched: boolean | null;
  /** Why the judge found the final answer right or wrong, when code could not settle it and the judge decided it; null otherwise. */
  finalWhy: string | null;
  statement: string | null;
  name: string | null;
  url: string | null;
  hints: number;
  studied: boolean;
  minutes: number | null;
  /** A pass after hints on a climbing entry: the screen asks "another item on this rung, or move up". */
  needsChoice: boolean;
  choice: "same" | "up" | null;
  /** This result made the entry mastered. */
  mastered: boolean;
  phase: "new" | "climbing" | "mastered";
  rungBefore: number;
  rungAfter: number;
  rungCount: number;
  /** An upkeep result that moved the entry's FSRS state. */
  movedFsrs: boolean;
  /** The user's own ticks on a design kept on paper: each key point of the reference, ticked or not. Null for work a verdict was given on. They count nothing (PD-27). */
  ticks: PointView[] | null;
  /** The skills the judge named as used badly in a capstone's work (PD-39), from the Practice entries; empty for any other result. */
  weak: WeakView[];
  /** The photos and files the user added to the work, which the window shows as the Upload tab does; the handwritten pages are apart. */
  added: ImageView[];
  /** The picture of a final answer that is a drawing (drawn on the pad, or a picture the learner added and chose); null for any other answer. */
  answerPicture: ImageView | null;
  /** A drawn answer typed in its notation (stage F2): the notation's name and the text as typed, shown with the app's picture of it; null otherwise. */
  typedDrawing: { label: string; text: string } | null;
  /** The pictures of the handwritten pages, in page order; empty when none. The window shows one with `getPracticeImage(itemId, id)`, which still works once the item is finished. */
  handwritten: ImageView[];
  /** What the judge read from the handwritten pages, as it wrote it out; null when the work had none or the judge did not read them. */
  read: string | null;
  /**
   * What the user typed and handed in, exactly as it was: the text box's words, the code box's code, or the code or answer pasted for an
   * outside problem. `as` says how it is drawn: words as typed, or code with its language (null when the language is not known). Null when
   * nothing was typed.
   */
  typed: { text: string; as: "text" | "code"; language: string | null } | null;
  /** The words and the site's result typed for an outside problem, as typed; null when there are none. */
  words: string | null;
  /** The final answer the user gave, for an item that asks for one; null for any other item. */
  finalAnswer: string | null;
  /** Where the judge found the work first went wrong, or what is wrong with the answer, when the judge found the final answer wrong; null otherwise. */
  wentWrong: string | null;
  /** The conversation button and where it stands (PD-30, P-5, P-14). */
  conversation: ConversationOffer;
  /** The verdict may be contested: it is a "not yet" the user's own report did not make, and it was not Give up (PD-28). */
  canContest: boolean;
  /** Every contest of this result, oldest first, with what came of it (a declined contest may be contested again, M24.6). */
  contests: ContestView[];
  /** After a contest that won: the verdict the attempt itself recorded, which the headline above no longer is; null when none won. */
  originalVerdict: string | null;
}

/** One skill a capstone's work used badly, as the result screen shows it (PD-39). */
export interface WeakView {
  /** The skill's name. */
  title: string;
  /** What the judge found, in a sentence. */
  why: string;
  /** True when the skill is on Practice's lists: it counts in Recent trouble and its next item aims at this. False: named here only (it is not started yet). */
  listed: boolean;
  /** The skill's phase now; null when it is not on the lists. */
  phase: "new" | "climbing" | "mastered" | null;
  /** The rung the judge says the work went wrong at: what "Back to rung N" offers. */
  rung: number;
  /** The skill is mastered, so it is due for upkeep on the next study day and the user may send it back down the ladder. */
  canGoBack: boolean;
  /** The finding Back to rung N answers; null when it cannot be answered. */
  findingId: number | null;
  /** The user sent the skill back down the ladder from this result. */
  wentBack: boolean;
  /** "Find what went wrong" is offered on this skill (PD-39): it is on the lists, so a conversation about it can move its ladder. */
  canFind: boolean;
  /** A conversation about this skill from this result was started: it is waiting ("open") or over ("ended"). */
  found: "none" | "open" | "ended";
}

export type ResultOpenResult = { ok: true; result: ResultView } | { ok: false; reason: string };

// ---- The API -------------------------------------------------------------------------------------------------------

export interface PracticeItemApi {
  /** Saves a pasted statement on the item at once; no call is made (P-15). */
  savePracticeStatement(itemId: number, text: string): Promise<PracticeOk>;
  /** Saves what the user typed or chose, as they go. */
  savePracticeWork(itemId: number, patch: WorkPatch): Promise<PracticeOk>;
  /** A screenshot, pasted from the clipboard or added from a file, saved as taken. */
  addPracticeImage(itemId: number, name: string, bytes: Uint8Array): Promise<AddImageResult>;
  removePracticeImage(itemId: number, imageId: number): Promise<AddImageResult>;
  /**
   * Replaces every picture of the item's handwritten pages with these PNGs, in page order ("Handwritten page 1", ...); photos the user
   * added stay. An empty list takes the pages off. The window calls it just before Submit and Finish, so the judge reads the latest pages.
   * Returns every picture of the item, photos and pages (a page has `page`).
   */
  savePracticeInkPages(itemId: number, pages: Uint8Array[]): Promise<AddImageResult>;
  /**
   * The picture of a final answer drawn on the pad (a PNG), replacing the one kept before; null takes it off. The window calls it with the
   * pages, just before Submit and before a hint or Give up reads the work.
   */
  savePracticeAnswerPicture(itemId: number, picture: Uint8Array | null): Promise<AddImageResult>;
  /** A drawing typed in its box's notation, drawn by the app: a PNG as a data address, or why it could not be drawn (`unavailable`: the tools could not run). */
  drawPracticeNotation(itemId: number, text: string): Promise<{ ok: true; picture: string } | { ok: false; reason: string; unavailable: boolean }>;
  /** A typed drawing's picture kept as the final answer's picture (none for a netlist); the window calls it where it saves a drawn one. */
  savePracticeTypedPicture(itemId: number): Promise<AddImageResult>;
  /** A saved screenshot as a data address the window can show; null when the file is gone. */
  getPracticeImage(itemId: number, imageId: number): Promise<string | null>;
  /** The picture of the page that holds an item's figure, as a data address; null when the item has none. */
  getPracticeFigure(itemId: number): Promise<string | null>;
  /** "Where are you stuck?": one live call gives a hint aimed at what the user wrote. */
  askPracticeHint(itemId: number, stuck: string): Promise<HintResult>;
  /** "No idea where to start": the item's first nudge at once, or one live call for a pasted problem. */
  showPracticeNudge(itemId: number): Promise<HintResult>;
  /** Study was opened beside the item: a pass after it counts as study. */
  openPracticeStudy(itemId: number): Promise<PracticeOk>;
  /** Give up: the item counts as not yet and the result screen opens. */
  givePracticeUp(itemId: number): Promise<ReportResult>;
  /** Report back: the report is saved, then the judge reads the work when there is work to read. */
  reportPracticeBack(itemId: number): Promise<ReportResult>;
  /** Submit, for an item answered in the app: the typed answer is saved, then checked by its key or its tests, then judged by key points. */
  submitPracticeAnswer(itemId: number): Promise<ReportResult>;
  /** Whether the code box can run code for this item now (Docker running, the language's checking container there). */
  getPracticeCodeBox(itemId: number): Promise<CodeBoxStatus>;
  /** Run: the example tests, in one sealed container start, on the code as saved. It counts for nothing. */
  runPracticeTests(itemId: number): Promise<RunTestsResult>;
  /** The judge again after it could not run; `skipCheck` counts the site's verdict alone, and `countNothing` counts nothing. */
  retryPracticeJudge(itemId: number, how: "again" | "skip" | "nothing"): Promise<ReportResult>;
  /** "This problem is broken": the item is set aside, its problem is marked broken, and a replacement is written at once. */
  markPracticeBroken(itemId: number, reason: string): Promise<PracticeOk>;
  getPracticeResult(attemptId: number): Promise<ResultOpenResult>;
  /** After a pass with hints: another item on the same rung, or move up. */
  choosePracticeAfterHints(attemptId: number, choice: "same" | "up"): Promise<PracticeOk>;
  /** Done on a sketch kept on paper: the reference design is revealed to be ticked. Nothing is judged and nothing counts (PD-27). */
  revealPracticeSketch(itemId: number): Promise<RevealResult>;
  /** The key points ticked so far, as numbers counted from 0, kept as the user goes. */
  savePracticeTicks(itemId: number, ticks: number[]): Promise<PracticeOk>;
  /** The user is done ticking: the item is finished, counts nothing, and the ticks pick the next item. */
  finishPracticeTicks(itemId: number): Promise<ReportResult>;
  /** "Back to rung N" on a weak finding of a capstone's result: the mastered skill goes back down the ladder (PD-21, PD-39). */
  backPracticeToRung(findingId: number): Promise<PracticeOk>;
  /** One call writes the reference of a pasted problem the user gave up on, or missed. */
  writePracticeReference(attemptId: number): Promise<ResultOpenResult>;
  /** A pasted statement given on the result screen, for a problem whose statement was never pasted. */
  savePracticeResultStatement(attemptId: number, text: string): Promise<ResultOpenResult>;
  /** The user leaves the result screen: the entry's next item is written. */
  leavePracticeResult(entryId: number): Promise<void>;
}

export const PRACTICE_ITEM_CHANNELS = {
  savePracticeStatement: "otto:save-practice-statement",
  savePracticeWork: "otto:save-practice-work",
  addPracticeImage: "otto:add-practice-image",
  removePracticeImage: "otto:remove-practice-image",
  savePracticeInkPages: "otto:save-practice-ink-pages",
  savePracticeAnswerPicture: "otto:save-practice-answer-picture",
  drawPracticeNotation: "otto:draw-practice-notation",
  savePracticeTypedPicture: "otto:save-practice-typed-picture",
  getPracticeImage: "otto:get-practice-image",
  getPracticeFigure: "otto:get-practice-figure",
  askPracticeHint: "otto:ask-practice-hint",
  showPracticeNudge: "otto:show-practice-nudge",
  openPracticeStudy: "otto:open-practice-study",
  givePracticeUp: "otto:give-practice-up",
  reportPracticeBack: "otto:report-practice-back",
  submitPracticeAnswer: "otto:submit-practice-answer",
  getPracticeCodeBox: "otto:get-practice-code-box",
  runPracticeTests: "otto:run-practice-tests",
  retryPracticeJudge: "otto:retry-practice-judge",
  markPracticeBroken: "otto:mark-practice-broken",
  getPracticeResult: "otto:get-practice-result",
  choosePracticeAfterHints: "otto:choose-practice-after-hints",
  writePracticeReference: "otto:write-practice-reference",
  revealPracticeSketch: "otto:reveal-practice-sketch",
  savePracticeTicks: "otto:save-practice-ticks",
  finishPracticeTicks: "otto:finish-practice-ticks",
  backPracticeToRung: "otto:back-practice-to-rung",
  savePracticeResultStatement: "otto:save-practice-result-statement",
  leavePracticeResult: "otto:leave-practice-result",
} as const;

/**
 * A guard against a broken message, not a limit on what the user gets: a picture (or another work file) larger than this is refused with a
 * plain message and never cut. The largest real screenshot measured (a 1280 by 800 window, 2026-12-01) is 356,007 bytes, so this is about
 * 84 times that. The box where such files are given names it behind its "?".
 */
export const MAX_IMAGE_BYTES = 30_000_000;
