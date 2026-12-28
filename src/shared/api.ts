// The bridge between the window and the main process. The main process owns all data
// and all model calls; the window may ask only for what is listed here. Both sides import
// these types, so a change to the bridge shows up as a type error on both.
import type { FiguresApi } from "./figures.ts";
import type { FormulaPassApi } from "./formula-pass.ts";
import type { WindowAction } from "./title-bar.ts";
import type { SchemeChoice } from "./scheme.ts";
import type { ShellView } from "./courses.ts";
import type { ReviewSettingsApi } from "./review-settings.ts";
import type { InboxApi } from "./inbox.ts";
import type { MaterialsApi } from "./materials.ts";
import type { LibrarianApi } from "./librarian-api.ts";
import type { LibraryGraph, Note, SearchHit } from "./notes.ts";
import type { CheckingApi } from "./checking.ts";
import type { DictationApi } from "./dictation.ts";
import type { FinderApi } from "./finder.ts";
import type { GitSetupApi } from "./git-setup.ts";
import type { PracticeApi } from "./practice.ts";
import type { PracticeConversationApi } from "./practice-conversation.ts";
import type { PracticeItemApi } from "./practice-item.ts";
import type { PracticeListsApi } from "./practice-lists.ts";
import type { PracticeScheduleApi } from "./practice-schedule.ts";
import type { FinishLessonResult, HistoryEntry, KeptLessonView, LearnEvent, LearnList, LearnOutline, OpenLessonResult, SourceFacts, WriteLessonResult } from "./learn.ts";
import type { Answers } from "./lesson.ts";
import type { ReviewApi } from "./review-session.ts";
import type { SettingsApi } from "./settings.ts";
import type { SignInApi } from "./sign-in.ts";
import type { StudyRecordApi } from "./study-record.ts";
import type { LifetimeApi } from "./lifetime.ts";
import type { NotificationsApi } from "./notifications.ts";
import type { ProblemsApi } from "./problems.ts";
import type { TimetableApi } from "./timetable.ts";
import type { UpdatesApi } from "./updates.ts";

/** The five modes (M12.1), in the order the sidebar shows them. */
export const MODES = ["review", "practice", "learn", "explore", "library"] as const;
export type Mode = (typeof MODES)[number];

/** Everything the sidebar can open: Home, the five modes, Notifications, Background, Stats, Theme and Settings. The courses are in the Library. */
export type View = "home" | Mode | "notifications" | "background" | "lifetime" | "theme" | "settings";
export const VIEWS: readonly View[] = ["home", ...MODES, "notifications", "background", "lifetime", "theme", "settings"];

export interface AppInfo {
  /** Today's study day, "YYYY-MM-DD" (the day turns at 4 a.m.). */
  studyDay: string;
  schemaVersion: number;
}

/** How the backups stand, for the line at Home's foot and the notification of one that failed (M13.3). */
export interface BackupStatus {
  /** "none": no backup tried yet; "ok": the latest one worked; "failed": the latest one failed its copy or its checks. */
  state: "none" | "ok" | "failed";
  /** When the newest good backup started, ISO 8601 in UTC; null if there is none. */
  lastGoodAt: string | null;
}

/** What the window can call, as `window.otto`. */
export interface OttoApi extends LibrarianApi, InboxApi, MaterialsApi, TimetableApi, SettingsApi, CheckingApi, FinderApi, PracticeApi, PracticeListsApi, PracticeItemApi, PracticeConversationApi, PracticeScheduleApi, ReviewSettingsApi, ReviewApi, DictationApi, StudyRecordApi, ProblemsApi, LifetimeApi, GitSetupApi, SignInApi, UpdatesApi, FormulaPassApi, FiguresApi, NotificationsApi {
  getAppInfo(): Promise<AppInfo>;
  /** Zooms the whole page (Electron's page zoom, as Ctrl and plus does): 1 is normal size. The Theme page's size choice calls it. */
  setPageZoom(factor: number): void;
  /** One of the window's three buttons was pressed (WindowButtons.tsx): minimise, maximise or restore, close. */
  windowAction(action: WindowAction): void;
  /** Whether the window is maximised: told once at the start and again at each change. Returns a function that stops listening. */
  onWindowMaximised(listener: (maximised: boolean) => void): () => void;
  /** The user's light or dark (Theme), so that the frame Windows draws round a pop-out matches the page. */
  windowScheme(choice: SchemeChoice): void;
  /** Tells the main process the user opened a view, for the events log. */
  viewOpened(view: View): Promise<void>;
  /** Tells the main process of an error nothing in the page caught, for the events log. */
  pageError(message: string, detail: string | null): void;
  /** Every note with its links, and how well the user remembers each (the Library's graph). */
  getLibraryGraph(): Promise<LibraryGraph>;
  /** One note by id, or null when there is none. */
  getNote(id: string): Promise<Note | null>;
  /** A concept whose note is not written yet, as the reader shows it; null when none has this id (or it is written now). */
  getShell(id: string): Promise<ShellView | null>;
  /** Instant keyword search over the notes; no model is called. */
  searchNotes(query: string): Promise<SearchHit[]>;
  getBackupStatus(): Promise<BackupStatus>;
  /** Learn: the concepts ready to learn, in teaching order. */
  getLearnList(): Promise<LearnList>;
  /** Learn: the window is on the Learn screen; the app starts writing the next lessons in the background. */
  prepareLessons(): Promise<void>;
  /** Learn: writes one concept's lesson now without opening it ("Write lesson"); this can take a minute or two. */
  writeLesson(noteId: string): Promise<WriteLessonResult>;
  /** Learn: asks for these lessons together ("Write all"), those whose note is still to be written too. The app writes them in the background. */
  writeLessons(noteIds: string[]): Promise<void>;
  /** Learn: gives lessons asked for together up. One being written now is finished. */
  stopLessons(noteIds: string[]): Promise<void>;
  /** Learn: goes on with the lessons asked for together now, instead of waiting for the model to be there again. */
  resumeLessons(): Promise<void>;
  /** Learn: opens a concept's lesson (writes it first when there is none; this can take a minute or two). */
  openLesson(noteId: string, courseCode?: string): Promise<OpenLessonResult>;
  /** Learn: saves the user's answers to a lesson's inline questions. */
  saveLessonAnswers(lessonId: number, answers: Answers): Promise<void>;
  /** Learn: finishes a lesson, which starts its concept. */
  finishLesson(lessonId: number): Promise<FinishLessonResult>;
  /** Learn: every course's concepts under their chapters and sections, each with where its lesson stands (Course outline). */
  getLearnOutline(): Promise<LearnOutline>;
  /** Learn: the finished lessons and re-teach units, newest first (History). */
  getLearnHistory(): Promise<HistoryEntry[]>;
  /** Learn: a finished lesson, to read again as it was shown; null when there is none. No model call. */
  openKeptLesson(lessonId: number): Promise<KeptLessonView | null>;
  /** Learn: one unit of a finished re-teach, to read again as it was shown; null when there is none. No model call. */
  openKeptReteach(reteachId: number, unit: number): Promise<KeptLessonView | null>;
  /** A citation's saved sources: what a reference gives of each and where it opens, by id; null for an id the store does not have. */
  getSourceFacts(sourceIds: string[]): Promise<Record<string, SourceFacts | null>>;
  /** The section of a saved source each quote stands in, outermost heading first, in the order asked; null where the text does not hold the quote. */
  getSourceSections(sourceId: string, quotes: { text: string; page?: number }[]): Promise<(string[] | null)[]>;
  /** Learn: progress while lessons are written. Returns a function that stops listening. */
  onLearnEvent(listener: (event: LearnEvent) => void): () => void;
}

/** The channel names the bridge uses; shared so the two sides cannot drift apart. */
export const CHANNELS = {
  getAppInfo: "otto:get-app-info",
  windowAction: "otto:window-action",
  getWindowMaximised: "otto:get-window-maximised",
  windowMaximised: "otto:window-maximised",
  windowScheme: "otto:window-scheme",
  viewOpened: "otto:view-opened",
  pageError: "otto:page-error",
  getLibraryGraph: "otto:get-library-graph",
  getNote: "otto:get-note",
  getShell: "otto:get-shell",
  searchNotes: "otto:search-notes",
  getBackupStatus: "otto:get-backup-status",
  getLearnList: "otto:get-learn-list",
  prepareLessons: "otto:prepare-lessons",
  writeLesson: "otto:write-lesson",
  writeLessons: "otto:write-lessons",
  stopLessons: "otto:stop-lessons",
  resumeLessons: "otto:resume-lessons",
  openLesson: "otto:open-lesson",
  saveLessonAnswers: "otto:save-lesson-answers",
  finishLesson: "otto:finish-lesson",
  learnEvent: "otto:learn-event",
  getLearnOutline: "otto:get-learn-outline",
  getLearnHistory: "otto:get-learn-history",
  openKeptLesson: "otto:open-kept-lesson",
  openKeptReteach: "otto:open-kept-reteach",
  getSourceFacts: "otto:get-source-facts",
  getSourceSections: "otto:get-source-sections",
} as const;
