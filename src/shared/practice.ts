// Practice, as the window sees it (milestone 3, PD-12 to PD-16, PD-44): a subject's practice plan, its
// settings, the yes page, and the ladders. The words the planner and the window share (workspaces, checks,
// recipes) live here too, so a change shows as a type error on both sides. Nothing here touches the disk or
// a model.

/** Where the user does the work of an item (PD-4). The microphone is not one: it is a flag of the text box. */
export const WORKSPACES = ["text_box", "code_box", "paper", "outside_site"] as const;
export type Workspace = (typeof WORKSPACES)[number];

/** How an item's work is checked (PD-5), strongest first. */
export const CHECKS = ["answer_key", "tests", "outside_verdict", "judge", "ticks"] as const;
export type Check = (typeof CHECKS)[number];

/** The kinds of rung a ladder is made of (PD-10). */
export const RUNG_KINDS = ["plain", "varied", "harder", "disguised", "mixed"] as const;
export type RungKind = (typeof RUNG_KINDS)[number];

export const WORKSPACE_LABEL: Record<Workspace, string> = {
  text_box: "type the answer in the app",
  code_box: "write code in the app",
  paper: "work on paper and add a photo",
  outside_site: "work on an outside site",
};

export const CHECK_LABEL: Record<Check, string> = {
  answer_key: "checked against an answer key",
  tests: "checked by running tests",
  outside_verdict: "checked by the site's own verdict",
  judge: "judged against key points",
  ticks: "checked by your own ticks",
};

/** The five kinds of rung in the words the user reads. */
export const RUNG_KIND_LABEL: Record<RungKind, string> = {
  plain: "Plain",
  varied: "Varied",
  harder: "Harder",
  disguised: "Disguised",
  mixed: "Mixed",
};

/** The workspaces and checks an entry's items use, with a one-line reason (PD-13). */
export interface Recipe {
  workspaces: Workspace[];
  checks: Check[];
  /** The language of the code box, such as "python"; null when the recipe has no code box. */
  codeLanguage: string | null;
  /** True when the text box has the microphone beside it. */
  microphone: boolean;
  /** The addresses of the sources its items come from; empty when the app writes them. */
  sources: string[];
  /** Why, in one plain line to the user. */
  reason: string;
}

/** What a subject may use for practice: the switches and the checking containers (PD-12, PD-13). */
export interface Allowed {
  outsideSites: boolean;
  codeBox: boolean;
  paper: boolean;
  microphone: boolean;
  /** The languages the code box may use: the subject's checking containers, and the ones its tool pick named. */
  languages: string[];
}

export type Account = "none" | "sign_in" | "paid";
/** Whether the app can read a site's pages: "unknown" when no page of it was tried. */
export type CanRead = "yes" | "no" | "unknown";

/** A source of the plan: a link the user gave, or a site the planner found (PD-3). */
export interface PlanSource {
  url: string;
  title: string;
  origin: "user" | "found";
  /** What it offers, in one plain line. */
  offers: string;
  /** True when the site checks answers itself. */
  checksAnswers: boolean;
  account: Account;
  canRead: CanRead;
}

/** How a problem fits the course, with each idea named by its concept key. */
export interface ProblemIdeas {
  needs: string[];
  practises: string[];
  otherWays: string[];
  /** What the learner would have to be told, because neither the course nor the problem gives it; never the problem's own insight. */
  beyond: string | null;
}

/** A problem the planner found on a site or in a list, for the problem bank (PD-14). */
export interface PlanBankProblem extends ProblemIdeas {
  key: string;
  /** The address of the source it was found on. */
  source: string;
  title: string;
  url: string;
  /** One line on what it asks. */
  summary: string;
  /** The planner's guess: 1 (easiest) to 5 (hardest). */
  difficulty: number;
  needsFigure: boolean;
}

export interface PlanCapstone {
  key: string;
  title: string;
  /** The keys of the skills it needs, which must all be mastered before it opens (PD-9). */
  needs: string[];
  recipe: Recipe;
  /** Why the subject has this capstone, in one line. */
  why: string;
}

/** The Practice planner's answer for a subject (PD-13), as code checked it. */
export interface PracticePlanAnswer {
  paragraph: string;
  sources: PlanSource[];
  bank: PlanBankProblem[];
  /** One recipe for every Apply concept, by the concept's key. */
  recipes: {
    concept: string;
    recipe: Recipe;
    task?: string;
    /** Existing skill on this note and the last rung this course needs, or a new task. */
    reuse?: number | null;
    target?: number | null;
  }[];
  capstones: PlanCapstone[];
  /** Why the subject has no capstones; null when it has some. */
  noCapstones: string | null;
}

/** The user's changes on the yes page; kept through "Plan practice again" where they still apply (PD-15). */
export interface PracticeEdits {
  /** A recipe the user picked for a concept, by concept key. */
  recipes: Record<string, Recipe>;
  /** The addresses of the sources the user unticked. */
  unticked: string[];
  /** The keys of the capstones the user took out. */
  capstonesDropped: string[];
}

/** One item of a rung, as the section planner specified it (PD-44). The item writer turns it into something to do. */
export interface ItemSpec {
  /** "bank": a problem of the problem bank; "outside": a problem on an outside site, by name and link; "written": the app writes it. */
  origin: "bank" | "outside" | "written";
  /** For "bank": the bank problem's key. */
  bank: string | null;
  /** For "outside": the problem's name and address. */
  name: string | null;
  url: string | null;
  /** For "written": what it should be like. */
  like: string | null;
  /** The insight it needs, in one line. */
  insight: string;
  /** The item it varies, as "rung.item" (for example "2.1"), or null. */
  varies: string | null;
  /** A bank problem it is modelled on, or null. */
  modelledOn: string | null;
  workspace: Workspace;
  checks: Check[];
  /** For an item done on an outside site: whether its answer is code (true) or words, a number or a worked answer (false). Absent when the planner did not say, which counts as code. */
  codeAnswer?: boolean | null;
  /** For outside and written problems, the other concepts the answer needs. Older ladders may omit this. */
  alsoUses?: string[] | null;
}

export interface RungSpec {
  number: number;
  kind: RungKind;
  items: ItemSpec[];
}

// ---- What the window shows ---------------------------------------------------------------------

/** Where a course's Practice stands on its card (PD-36). */
export type PracticeStage =
  /** The course has not had its yes. */
  | "idle"
  /** The course has had its yes; Practice is planned once the tool finder is done and the files that hold problems are read. */
  | "waiting"
  /** An approved course whose Practice was never planned (a course from before Practice, or planning never started): the "Set up Practice" offer. */
  | "offer"
  /** The user switched Practice off for this course. The Practice settings window can set it up. */
  | "off"
  /** The course has no Apply concepts: it has no Practice. */
  | "none"
  | "planning"
  /** The plan waits for the user's yes. */
  | "ready"
  | "approved"
  | "failed";

export interface RecipePreset {
  id: string;
  label: string;
}

export interface LinkView {
  id: number;
  url: string;
  line: string;
  /** Whether the app could read the link's pages when the planner looked; "unknown" before then. */
  canRead: CanRead;
}

/** Where a problem of the user's own file sits in it: the page of a PDF, and the problem's own number or name. Either may be missing. */
export interface FileRef {
  page: number | null;
  label: string | null;
}

/** Where a file's read stands (PD-14): waiting behind the files before it, its call running, its problems in the bank, or a read that did not work out. */
export type FileReadStatus = "waiting" | "reading" | "read" | "failed";

/** One problem read from a practice file, as the yes page and the settings list it. */
export interface FileProblemView {
  key: string;
  title: string;
  /** "page 3, Question 4": where it is in the file. */
  where: string;
  /** The titles of the course's concepts it uses. */
  skills: string[];
  difficulty: number | null;
  /** The file gave a solution for it (otherwise the app writes the reference, and marks it as its own, P-9). */
  hasSolution: boolean;
  needsFigure: boolean;
  /** A picture of its page is kept. A problem that needs a figure without a picture is used only as a model for new problems. */
  figureKept: boolean;
}

/** A practice file the user gave a subject (PD-14). */
export interface PracticeFileView {
  /** The id of its row in practice_sources. */
  id: number;
  /** The name the file had when it was given. */
  name: string;
  title: string;
  status: FileReadStatus;
  /** Why the read failed, or null. */
  note: string | null;
  /** What the file is, in one line, as the reading call wrote it. */
  offers: string;
  /** The user's tick on the yes page: only a ticked file's problems are offered to the ladders. */
  ticked: boolean;
  problems: FileProblemView[];
  /** The file was read after the plan was made, so the plan has not seen its problems (plan again to use them). */
  afterPlan: boolean;
}

export interface PracticeSettingsView {
  /** Whether the course is practised at all: on until the user switches it off, on the course plan's yes page. */
  on: boolean;
  outsideSites: boolean;
  codeBox: boolean;
  paper: boolean;
  microphone: boolean;
  words: string;
  links: LinkView[];
  /** Why the code box cannot be used even when its switch is on (no checking container, no pick); null when it can. */
  codeBoxProblem: string | null;
  /** True when the settings changed after the latest plan was made: "Plan practice again" is offered. */
  changed: boolean;
  /** True while the app makes its first choice of the ways and links (practice/suggest.ts), before the course's yes. */
  suggesting: boolean;
}

export interface SourceView {
  url: string;
  title: string;
  origin: "user" | "found";
  offers: string;
  checksAnswers: boolean;
  account: Account;
  canRead: CanRead;
  ticked: boolean;
}

export interface SkillYesView {
  key: string;
  title: string;
  section: string;
  recipe: Recipe;
  /** The recipe in one plain sentence. */
  recipeText: string;
  /** The planner's own recipe for the skill in a few words, as the menu's line that picks it. */
  planned: string;
  /** The preset the recipe is, "planned" when it is the planner's own, or "custom". */
  presetId: string;
  /** True when the user chose this recipe. */
  edited: boolean;
}

export interface CapstoneYesView {
  key: string;
  title: string;
  /** The titles of the skills it needs. */
  needs: string[];
  recipeText: string;
  /** Its recipe in a few words, as a skill's menu words it. */
  way: string;
  why: string;
  dropped: boolean;
}

/** What the practice plan's yes page shows (PD-15). */
export interface PracticeYesView {
  paragraph: string;
  sources: SourceView[];
  skills: SkillYesView[];
  capstones: CapstoneYesView[];
  /** Why the subject has no capstones; null when it has some. */
  noCapstones: string | null;
  /** The ways the user can pick for a skill in place of the planner's own. */
  presets: RecipePreset[];
  /** A line saying a recipe uses a code box whose checking tools are not downloaded yet; null when none does. */
  toolsNote: string | null;
}

export interface RungView {
  number: number;
  kind: RungKind;
  /** One plain sentence for each item. */
  items: string[];
}

/** Where an entry starts on its ladder, while the user can still choose it (start.ts). */
export interface EntryStartView {
  /** The rung it starts on now. */
  rung: number;
  /** The rung the app suggests; the user chose another when the two differ. */
  suggested: number;
  /** Why the suggestion is above rung 1, to the user; empty when it is rung 1. */
  reason: string;
}

export interface EntryLadderView {
  target: number | null;
  key: string;
  title: string;
  kind: "skill" | "capstone";
  recipeText: string;
  /** True when the section call proposed this entry's recipe (a concept a refine added) and the user has not looked at it yet. */
  recipeProposed: boolean;
  /** Null when the ladder is not planned yet. */
  rungs: RungView[] | null;
  /** Where it starts; null once the user has touched it (a result, Too easy, an item begun) or when its ladder has one rung or none. */
  start: EntryStartView | null;
}

export type SectionStatus = "not_planned" | "waiting" | "planning" | "planned" | "failed";

/**
 * Where a finished lesson's page offers to plan Practice ladders (the user, 2026-12-17): ladders are planned only when asked, the lesson's
 * concept is a skill of an approved Practice plan, and its ladder is not planned.
 */
export interface LadderOfferPlace {
  subject: string;
  section: string;
}

/** The offered section's ladders now, for the finished lesson's page. */
export interface LadderOfferState {
  section: string;
  /** How many of the section's entries have no ladder: what the press plans, skills not started yet included. */
  missing: number;
  /** "waiting" counts as planning: the section is queued. */
  status: "not_planned" | "planning" | "planned" | "failed";
  /** Why the last try failed; null otherwise. */
  note: string | null;
  /** True while the usage stop holds the ladder planner's model: a press runs past it. */
  pastStop: boolean;
}

export interface SectionLaddersView {
  section: string;
  status: SectionStatus;
  /** Plain words: why it waits, or why it failed. */
  note: string | null;
  entries: EntryLadderView[];
}

export interface SubjectPracticeView {
  subject: string;
  stage: PracticeStage;
  /** Plain words: why planning failed, or what it waits for. */
  note: string | null;
  settings: PracticeSettingsView;
  /** The ways of practising a skill the subject allows, for the menus. */
  presets: RecipePreset[];
  /** The yes page, while the plan waits for the yes. */
  yes: PracticeYesView | null;
  /** The ladders, section by section, once the plan has had its yes. */
  sections: SectionLaddersView[];
  /** The refine area's state: "refining" while the planner works on a refine. */
  refining: boolean;
  /** The user's words of the refine that failed last, for the box they were typed in; null when none did. */
  refineFailed: string | null;
  /** The course's files that hold problems (their uses say so, on the course's Materials), with the problems read from each (PD-14). */
  files: PracticeFileView[];
}

export interface PracticeView {
  subjects: SubjectPracticeView[];
}

export type PracticeResult = { ok: true } | { ok: false; reason: string };

export interface PracticeApi {
  getPractice(): Promise<PracticeView>;
  /**
   * "Set up Practice", "Try again" after a failure, and "Plan practice again": plans the subject's Practice now. For a course whose
   * Practice was off it switches it on, and the files that hold problems are read first.
   */
  setUpPractice(subject: string): Promise<PracticeResult>;
  /**
   * Whether the course is practised: the switch on the course plan's yes page, before the yes. Off also answers "No thanks" on the
   * offer of a course that has had its yes.
   */
  setPracticeWanted(subject: string, on: boolean): Promise<void>;
  /** Refines the plan waiting for the yes with the user's words. */
  refinePractice(subject: string, text: string): Promise<PracticeResult>;
  /** Asks for capstones when the plan has none. */
  askForCapstones(subject: string): Promise<PracticeResult>;
  setPracticeRecipe(subject: string, concept: string, preset: string): Promise<void>;
  setPracticeSourceTicked(subject: string, url: string, ticked: boolean): Promise<void>;
  /** Reads a file again after its read did not work out. */
  readPracticeFileAgain(subject: string, id: number): Promise<PracticeResult>;
  readAllPracticeFilesAgain(subject: string): Promise<PracticeResult>;
  retryPracticeSections(sections: { subject: string; section: string }[]): Promise<void>;
  /** The yes page's tick on a file: whether its problems are offered to the ladders. It is the file's use "Problems", so the course's Materials shows the same. */
  setPracticeFileTicked(subject: string, id: number, ticked: boolean): Promise<void>;
  setCapstoneDropped(subject: string, key: string, dropped: boolean): Promise<void>;
  /** The user's yes: the entries are made. */
  approvePractice(subject: string): Promise<PracticeResult>;
  /** The course's plan is shown for its yes: the app makes its first choice of how the course is practised, once (practice/suggest.ts). */
  suggestPracticeSetup(subject: string): Promise<void>;
  setPracticeSwitch(subject: string, which: "outsideSites" | "codeBox" | "paper" | "microphone", on: boolean): Promise<void>;
  setPracticeWords(subject: string, words: string): Promise<PracticeResult>;
  addPracticeLink(subject: string, url: string, line: string): Promise<PracticeResult>;
  removePracticeLink(subject: string, id: number): Promise<void>;
  setPracticeLinkLine(subject: string, id: number, line: string): Promise<PracticeResult>;
  /**
   * Plans one section's ladders now, past the usage stop. "Plan it now" asks for scope "missing" (only the entries with no ladder);
   * "Plan this section again" asks for "all" (every entry of the section).
   */
  planPracticeSection(subject: string, section: string, scope: "missing" | "all"): Promise<void>;
  /** The offered section's ladders now, for a finished lesson's page; null when the course or section is gone. */
  getLadderOffer(subject: string, section: string): Promise<LadderOfferState | null>;
  /** The user has looked at a proposed recipe, or changed it: the notice goes. */
  dismissRecipeNotice(subject: string, entry: string): Promise<void>;
  /** Changes the recipe of an entry whose recipe the section call proposed. */
  setEntryRecipe(subject: string, entry: string, preset: string): Promise<void>;
  /** The rung an untouched entry starts on; null goes back to the app's suggestion. */
  setEntryStart(subject: string, entry: string, rung: number | null): Promise<void>;
}

export const PRACTICE_CHANNELS = {
  getPractice: "otto:get-practice",
  setUpPractice: "otto:set-up-practice",
  setPracticeWanted: "otto:set-practice-wanted",
  refinePractice: "otto:refine-practice",
  askForCapstones: "otto:ask-for-capstones",
  setPracticeRecipe: "otto:set-practice-recipe",
  setPracticeSourceTicked: "otto:set-practice-source-ticked",
  readPracticeFileAgain: "otto:read-practice-file-again",
  readAllPracticeFilesAgain: "otto:read-all-practice-files-again",
  retryPracticeSections: "otto:retry-practice-sections",
  setPracticeFileTicked: "otto:set-practice-file-ticked",
  setCapstoneDropped: "otto:set-capstone-dropped",
  approvePractice: "otto:approve-practice",
  setPracticeSwitch: "otto:set-practice-switch",
  suggestPracticeSetup: "otto:suggest-practice-setup",
  setPracticeWords: "otto:set-practice-words",
  addPracticeLink: "otto:add-practice-link",
  removePracticeLink: "otto:remove-practice-link",
  setPracticeLinkLine: "otto:set-practice-link-line",
  planPracticeSection: "otto:plan-practice-section",
  getLadderOffer: "otto:get-ladder-offer",
  dismissRecipeNotice: "otto:dismiss-recipe-notice",
  setEntryRecipe: "otto:set-entry-recipe",
  setEntryStart: "otto:set-entry-start",
} as const;

/** A web address as one comparable form: lower-case host, no "www.", no fragment, no trailing slash. Null when it is not an http(s) address. */
export function normalizeUrl(address: string): string | null {
  try {
    const u = new URL(address.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${host}${u.port === "" ? "" : `:${u.port}`}${path}${u.search}`;
  } catch {
    return null;
  }
}

/** Why a link cannot be added to a course's list, in the words the main process uses, or null. */
export function linkProblem(url: string, listed: readonly string[]): string | null {
  const wanted = normalizeUrl(url);
  if (wanted === null) return "That is not a web address. It must start with https://.";
  if (listed.some((u) => normalizeUrl(u) === wanted)) return "This link is already in the list.";
  return null;
}
