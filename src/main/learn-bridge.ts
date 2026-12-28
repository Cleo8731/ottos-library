// The Learn mode's side of the bridge: the window asks, the lesson service answers, and
// the service's progress messages are pushed to the window.
import { BrowserWindow, ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { StudyDb } from "../core/db.ts";
import { logEvent } from "../core/events.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { advancedOptions } from "../core/options.ts";
import type { CodeChecking } from "../core/containers/code-tool.ts";
import { LessonService } from "../core/teach/lessons.ts";
import type { AskedNotes } from "../core/teach/lesson-asks.ts";
import type { TextFigures } from "../core/figures/figures.ts";
import { CHANNELS } from "../shared/api.ts";
import type { LadderOfferPlace } from "../shared/practice.ts";
import type { FinishLessonResult, HistoryEntry, KeptLessonView, LearnList, LearnOutline, OpenLessonResult, SourceFacts, WriteLessonResult } from "../shared/learn.ts";
import { SourceReferences } from "../core/sources/reference.ts";
import { keptLesson, keptReteachUnit, learnOutline, lessonHistory } from "../core/teach/outline.ts";
import { backupNow } from "./backups.ts";
import { errors } from "./error-log.ts";

/**
 * `onStarted` is called with the concept after it is started (a lesson was finished): the Librarian then brings the
 * next note forward, because one fewer written note is ahead of the user, and Review's first question for the
 * concept is written. `askedNotes` is the Librarian's side of "Write all". `ladderOffer` says where the finished lesson's page offers to plan Practice ladders (the Practice planner's).
 */
export function registerLearnBridge(
  db: StudyDb,
  studyDir: string,
  notes: NoteStore,
  usage?: PlanUsage,
  onStarted?: (noteId: string) => void,
  codeChecking?: CodeChecking,
  figures?: TextFigures,
  ladderOffer?: (course: string, noteId: string) => LadderOfferPlace | null,
  askedNotes?: AskedNotes,
): LessonService {
  const service = new LessonService({
    db,
    studyDir,
    notes,
    ...(figures === undefined ? {} : { figures }),
    ...(usage === undefined ? {} : { usage }),
    ...(codeChecking === undefined ? {} : { codeChecking }),
    ...(ladderOffer === undefined ? {} : { ladderOffer }),
    ...(askedNotes === undefined ? {} : { askedNotes }),
    // Settings > Advanced, read at each run, so a change applies the next time Learn is opened.
    ahead: () => advancedOptions(db).lessonsAhead,
    aheadInClass: () => advancedOptions(db).classLessonsAhead,
    onEvent: (event) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send(CHANNELS.learnEvent, event);
    },
    // A backup when a session ends (M13.3): finishing a lesson ends the study of that concept.
    onFinished: ({ lessonId, noteId }) => {
      onStarted?.(noteId);
      void backupNow(`lesson ${lessonId} finished`).catch((e: unknown) => errors.report("backup, after a lesson", e));
    },
  });

  /** Writing ahead runs in the background; a failure is logged and the user meets it when they open the lesson. `first`: the course just studied. */
  const writeAhead = (first?: string): void => {
    service.prepareAhead(first).catch((e: unknown) => logEvent(db, "lesson_write_ahead_failed", { error: e instanceof Error ? e.message : String(e) }));
  };

  ipcMain.handle(CHANNELS.getLearnList, (): LearnList => service.list());
  ipcMain.handle(CHANNELS.prepareLessons, (): void => writeAhead());
  ipcMain.handle(CHANNELS.getLearnOutline, (): LearnOutline => learnOutline(db, notes, service.list(), service.asks.pausedText));
  ipcMain.handle(CHANNELS.getLearnHistory, (): HistoryEntry[] => lessonHistory(db, notes));
  ipcMain.handle(CHANNELS.openKeptLesson, (_event, lessonId: unknown): KeptLessonView | null => (typeof lessonId === "number" ? keptLesson(db, studyDir, notes, lessonId) : null));
  ipcMain.handle(CHANNELS.openKeptReteach, (_event, reteachId: unknown, unit: unknown): KeptLessonView | null =>
    typeof reteachId === "number" && typeof unit === "number" ? keptReteachUnit(db, notes, reteachId, unit) : null,
  );
  const references = new SourceReferences(studyDir);
  ipcMain.handle(CHANNELS.getSourceFacts, async (_event, sourceIds: unknown): Promise<Record<string, SourceFacts | null>> => {
    if (!Array.isArray(sourceIds)) return {};
    const ids = sourceIds.filter((id): id is string => typeof id === "string");
    const facts = await Promise.all(ids.map((id) => references.facts(id)));
    return Object.fromEntries(ids.map((id, i) => [id, facts[i] ?? null]));
  });
  ipcMain.handle(CHANNELS.getSourceSections, (_event, sourceId: unknown, quotes: unknown): (string[] | null)[] => {
    if (typeof sourceId !== "string" || !Array.isArray(quotes)) return [];
    const places = quotes.map((q: unknown) => {
      const { text, page } = (q ?? {}) as { text?: unknown; page?: unknown };
      return { text: typeof text === "string" ? text : "", ...(typeof page === "number" ? { page } : {}) };
    });
    return references.sections(sourceId, places);
  });
  // The window is not trusted to send only what the bridge promises.
  ipcMain.handle(CHANNELS.writeLesson, (_event, noteId: unknown): Promise<WriteLessonResult> | WriteLessonResult => {
    if (typeof noteId !== "string") return { ok: false, message: "No concept was named." };
    return service.write(noteId);
  });
  const idsOf = (sent: unknown): string[] => (Array.isArray(sent) ? sent.filter((id): id is string => typeof id === "string") : []);
  ipcMain.handle(CHANNELS.writeLessons, (_event, noteIds: unknown): void => service.asks.ask(idsOf(noteIds)));
  ipcMain.handle(CHANNELS.stopLessons, (_event, noteIds: unknown): void => service.asks.giveUp(idsOf(noteIds)));
  ipcMain.handle(CHANNELS.resumeLessons, (): void => service.asks.resume());
  ipcMain.handle(CHANNELS.openLesson, (_event, noteId: unknown, courseCode: unknown): Promise<OpenLessonResult> | OpenLessonResult => {
    if (typeof noteId !== "string") return { ok: false, message: "No concept was named." };
    return service.open(noteId, typeof courseCode === "string" ? courseCode : undefined);
  });
  ipcMain.handle(CHANNELS.saveLessonAnswers, (_event, lessonId: unknown, answers: unknown): void => {
    if (typeof lessonId === "number") service.saveAnswers(lessonId, answers);
  });
  ipcMain.handle(CHANNELS.finishLesson, (_event, lessonId: unknown): FinishLessonResult => {
    if (typeof lessonId !== "number") return { ok: false, message: "No lesson was named." };
    const result = service.finish(lessonId);
    // After a lesson ends, the next ones are written ahead, the course just studied first.
    if (result.ok) writeAhead(result.course ?? undefined);
    return result;
  });
  return service;
}
