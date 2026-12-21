// The tool finder's part of the bridge (RD-61): what a course's card shows of the tools its questions could be checked
// with, and what the user can press. Both the window and the main process import it.
import type { TermLine } from "./terminal.ts";
import type { DockerStatus } from "./checking.ts";

/** A library on the yes card. */
export interface PickedLibraryView {
  name: string;
  version: string;
  /** The size of its own download in bytes (what it depends on comes too and adds more), or null when not known. For a JavaScript library it is the unpacked size. */
  downloadBytes: number | null;
  /** The finder's plain line on why. */
  why: string;
  ticked: boolean;
}

/** A name the registry did not have; it was dropped. */
export interface NotFoundView {
  name: string;
  kind: "library" | "container" | "language";
}

/** One language on the yes card, with its own tick box. */
export interface PickedLanguageView {
  /** The language's id in the app's table ("python", "go"); the buttons send it back. */
  language: string;
  /** Its plain name: "Python", "JavaScript and TypeScript". */
  name: string;
  /** Where its libraries come from ("PyPI", "npm"), or null when the app can only run its standard library. */
  indexName: string | null;
  base: { name: string; downloadBytes: number | null; /** True when Docker already has the image; null when Docker could not be asked. */ present: boolean | null };
  libraries: PickedLibraryView[];
  /** False when the user unticked the language. */
  ticked: boolean;
}

/** What the finder picked, as the yes card shows it. */
export interface PickView {
  summary: string;
  languages: PickedLanguageView[];
  notFound: NotFoundView[];
  /** What Download fetches, in bytes: the ticked languages' ticked libraries, and each base unless Docker has it. Null when no size is known. */
  totalBytes: number | null;
}

/** A checking container a subject has now, for one language. */
export interface ToolContainerView {
  language: string;
  /** Its plain name: "Python". */
  languageName: string;
  base: string;
  libraries: { name: string; version: string }[];
  sizeBytes: number | null;
}

/** A library a writer asked for, shown as a small yes card. */
export interface LibraryRequestView {
  id: number;
  /** The plain name of the language the library is for. */
  languageName: string;
  name: string;
  version: string;
  downloadBytes: number | null;
  why: string;
  /** Whether the Add is running; its lines are in the course's terminal box (SubjectToolsView.log). */
  adding: boolean;
  /** Why the last Add failed; null otherwise. */
  problem: string | null;
}

/**
 * Where a course's tools stand:
 * "offer": approved before the finder existed, never looked at: the one-time "Find checking tools" offer;
 * "idle": nothing to show (the offer was turned down, or the course is not approved);
 * "finding": the finder is at work; "failed": its call did not work out;
 * "pick": its pick waits for the user's yes; "nothing": no code would check this course;
 * "downloading": the yes was given; "ready": the latest pick is built; "declined": the user said Not now.
 */
export type ToolsStage = "offer" | "idle" | "finding" | "failed" | "pick" | "nothing" | "downloading" | "ready" | "declined";

export interface SubjectToolsView {
  subject: string;
  stage: ToolsStage;
  /** Plain words: why the finder failed, why the last download failed (stage "pick"), or what the finder said for "nothing". */
  note: string | null;
  pick: PickView | null;
  /** What the latest download or Add of the course's tools printed since the app started, oldest first; null when there was none. */
  log: TermLine[] | null;
  /** The checking containers the subject has now, one for each language; they stay while a newer pick waits. */
  containers: ToolContainerView[];
  requests: LibraryRequestView[];
}

export interface ToolsView {
  /** Whether Docker Desktop is there and running; null when it was not looked for (no card needs it). */
  docker: DockerStatus | null;
  subjects: SubjectToolsView[];
}

export interface FinderApi {
  /** What each approved course's card shows of its tools. */
  getTools(): Promise<ToolsView>;
  /** Runs the finder for a course: the one-time offer's button, "Find tools again", and Try again after a failure. */
  findTools(subject: string): Promise<void>;
  /** "No thanks" on the one-time offer: it is not shown again. */
  dismissToolsOffer(subject: string): Promise<void>;
  setLibraryTicked(subject: string, language: string, name: string, ticked: boolean): Promise<void>;
  /** Ticks or unticks a whole language on the yes card. */
  setLanguageTicked(subject: string, language: string, ticked: boolean): Promise<void>;
  /** The user's yes: downloads each ticked language's base and builds its checking container. Says why it did not start, in plain words, when it did not. */
  downloadTools(subject: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** "Not now" on the yes card. */
  declineTools(subject: string): Promise<void>;
  /** "Add" on a requested library: rebuilds the checking container with it. */
  addLibrary(id: number): Promise<{ ok: true } | { ok: false; reason: string }>;
  confirmLibraries(subject: string, ids: number[]): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** "Not now" on a requested library: it is not shown again. */
  dismissLibrary(id: number): Promise<void>;
}

export const FINDER_CHANNELS = {
  getTools: "otto:get-tools",
  findTools: "otto:find-tools",
  dismissToolsOffer: "otto:dismiss-tools-offer",
  setLibraryTicked: "otto:set-library-ticked",
  setLanguageTicked: "otto:set-language-ticked",
  downloadTools: "otto:download-tools",
  declineTools: "otto:decline-tools",
  addLibrary: "otto:add-library",
  confirmLibraries: "otto:confirm-libraries",
  dismissLibrary: "otto:dismiss-library",
} as const;

/** A size in plain words: "130 MB", "850 KB". Null is "size not known". */
export function sizeText(bytes: number | null): string {
  if (bytes === null) return "size not known";
  if (bytes < 1000 * 1000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1000 * 1000 * 1000) return `${bytes < 10_000_000 ? (bytes / 1e6).toFixed(1) : Math.round(bytes / 1e6)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}
