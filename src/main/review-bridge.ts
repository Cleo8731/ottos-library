// Review's side of the bridge (RD-29 to RD-36, RD-43 to RD-45): the window asks, the sitting service answers. The window
// is not trusted to send only what the bridge promises, so every message is checked here; the core checks the rest.
// Review and Home are told when something they show changed on its own (a question was written).
import { BrowserWindow, ipcMain } from "electron";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { CodeChecking } from "../core/containers/code-tool.ts";
import type { StudyDb } from "../core/db.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { dayPlanFor } from "../core/review/plan.ts";
import { couldNotWriteIds, homeReview } from "../core/review/home.ts";
import { readSubjects } from "../core/review/inputs.ts";
import { goalProgress } from "../core/review/progress.ts";
import type { QuestionQueue } from "../core/review/queue.ts";
import { ReviewSessions } from "../core/review/session.ts";
import { studyDayOf } from "../core/study-day.ts";
import type { LearnList } from "../shared/learn.ts";
import type { Answers, Response } from "../shared/lesson.ts";
import type { ProbeReply } from "../shared/probe.ts";
import type { DayPlan } from "../shared/review.ts";
import { backupAfter } from "./backups.ts";
import { REVIEW_CHANNELS as CH, type GoalProgress, type HomeLesson, type HomeReview, type OpenReviewOptions, type ReviewView, type SkipResult } from "../shared/review-session.ts";

/** Tells every window something changed, after a short wait so a burst of changes is one message. */
function notifier(waitMs: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(CH.reviewChanged);
    }, waitMs);
  };
}

const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const isNote = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]+-\d+$/.test(v);

/** The options as the window sent them: Keep going's count must be a whole number of 1 or more, or "all". */
function optionsOf(v: unknown): OpenReviewOptions {
  const keepGoing = (v as { keepGoing?: unknown } | null | undefined)?.keepGoing;
  if (keepGoing === "all") return { keepGoing: "all" };
  return isId(keepGoing) ? { keepGoing } : {};
}

export interface ReviewBridge {
  sessions: ReviewSessions;
  /** Tells the windows that something changed (the writing queue calls this as questions are written). */
  changed(): void;
}

/**
 * `lessons` gives Learn's list, for the next lesson of each course on Home (RD-44). `notes` and `usage` are for the conversation
 * and the re-teach, which read the notes and call the Teacher (RD-37, RD-39).
 */
export function registerReviewBridge(db: StudyDb, studyDir: string, queue: QuestionQueue, lessons: () => LearnList, notes: NoteStore, usage?: PlanUsage, codeChecking?: CodeChecking): ReviewBridge {
  // The conversation streams its explanation, so its changes are passed on after a shorter wait than the rest.
  const changed = notifier(100);
  const sessions = new ReviewSessions({
    db,
    studyDir,
    queue,
    notes,
    ...(usage === undefined ? {} : { usage }),
    ...(codeChecking === undefined ? {} : { call: { codeChecking } }),
    onChange: changed,
    // A backup after a finished sitting, as after a lesson (PD-34).
    onSittingFinished: () => backupAfter("review sitting finished"),
  });
  const deps = { db, studyDir, queue };

  ipcMain.handle(CH.openReview, (_e, options: unknown): ReviewView => sessions.open(optionsOf(options)));
  ipcMain.handle(CH.getReviewView, (): ReviewView => sessions.view());
  ipcMain.handle(CH.submitReviewAnswer, (_e, answerId: unknown, response: unknown): ReviewView => {
    if (!isId(answerId) || typeof response !== "object" || response === null) throw new Error("A question and an answer were not named.");
    return sessions.submit(answerId, response as Response);
  });
  ipcMain.handle(CH.skipReviewQuestion, (_e, answerId: unknown): SkipResult => {
    if (!isId(answerId)) throw new Error("No question was named.");
    return sessions.skip(answerId);
  });
  ipcMain.handle(CH.undoReviewSkip, (_e, answerId: unknown): ReviewView => {
    if (!isId(answerId)) throw new Error("No question was named.");
    return sessions.undoSkip(answerId);
  });
  ipcMain.handle(CH.cornerBackToNormal, (_e, noteId: unknown): void => {
    if (isNote(noteId)) sessions.cornerBackToNormal(noteId);
  });
  ipcMain.handle(CH.cornerSeeMoreOften, (_e, noteId: unknown): void => {
    if (isNote(noteId)) sessions.cornerSeeMoreOften(noteId);
  });
  ipcMain.handle(CH.finishQuizForNow, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.finishForNow(sessionId) : sessions.view()));
  ipcMain.handle(CH.setReviewTick, (_e, sessionId: unknown, noteId: unknown, ticked: unknown, note: unknown): void => {
    if (isId(sessionId) && isNote(noteId) && typeof ticked === "boolean" && typeof note === "string") sessions.setTick(sessionId, noteId, ticked, note);
  });
  ipcMain.handle(CH.keyIsWrong, (_e, sessionId: unknown, answerId: unknown, line: unknown): ReviewView => {
    if (!isId(sessionId) || !isId(answerId)) return sessions.view();
    return sessions.keyIsWrong(sessionId, answerId, typeof line === "string" ? line : "");
  });
  ipcMain.handle(CH.continueReview, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.continueReview(sessionId) : sessions.view()));
  ipcMain.handle(CH.probeReply, (_e, sessionId: unknown, turnNumber: unknown, reply: unknown, thinking: unknown): ReviewView => {
    if (!isId(sessionId) || !isId(turnNumber) || typeof reply !== "object" || reply === null) return sessions.view();
    return sessions.probeReply(sessionId, turnNumber, reply as ProbeReply, typeof thinking === "string" ? thinking : "");
  });
  ipcMain.handle(CH.probeContinue, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.probeContinue(sessionId) : sessions.view()));
  ipcMain.handle(CH.teachMeNow, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.teachMeNow(sessionId) : sessions.view()));
  ipcMain.handle(CH.writeReteach, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.writeReteach(sessionId) : sessions.view()));
  ipcMain.handle(CH.saveReteachProgress, (_e, reteachId: unknown, unitAt: unknown, answers: unknown): void => {
    if (isId(reteachId) && typeof unitAt === "number" && typeof answers === "object" && answers !== null) sessions.saveReteachProgress(reteachId, unitAt, answers as Record<number, Answers>);
  });
  ipcMain.handle(CH.leaveConversation, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.leaveConversation(sessionId) : sessions.view()));
  ipcMain.handle(CH.finishReteach, (_e, reteachId: unknown): ReviewView => (isId(reteachId) ? sessions.finishReteach(reteachId) : sessions.view()));
  ipcMain.handle(CH.reviewScreenLeft, (_e, sessionId: unknown): void => {
    if (isId(sessionId)) sessions.screenLeft(sessionId);
  });

  ipcMain.handle(CH.homeOpened, (): void => {
    // Writing ahead is background work: a scan that fails leaves Home as it was.
    try {
      queue.rescan();
    } catch {
      // Review's opening writes what it needs.
    }
  });
  ipcMain.handle(CH.getHomeReview, (): HomeReview => homeReview(deps));
  ipcMain.handle(CH.tryWritingAgain, (): void => {
    // The user pressed, so this runs past the usage stop; the window is not held up by the minute each question takes.
    const ids = couldNotWriteIds(deps, studyDayOf(new Date()));
    void queue.tryAgain(ids, () => changed()).finally(changed);
    changed();
  });
  ipcMain.handle(CH.getGoalProgress, (): GoalProgress[] => goalProgress(db, studyDayOf(new Date())));
  ipcMain.handle(CH.getReviewWhy, (): DayPlan | null => {
    const planned = dayPlanFor({ db, studyDir }, studyDayOf(new Date()));
    return planned.ready ? planned.plan : null;
  });
  ipcMain.handle(CH.getHomeLessons, (): HomeLesson[] => {
    const names = new Map(readSubjects(db).map((s) => [s.code, s.name] as const));
    const seen = new Set<string>();
    const out: HomeLesson[] = [];
    // The next lesson of each course in Learn's order: the first entry of its subject that is not waiting for another. A concept
    // started with no lesson (a course learned in class, or a Studied before mark) is never a next lesson: its lesson is there only
    // when the user wants one. The same holds for a concept that waits for its class to cover its topic.
    for (const e of lessons().entries) {
      if (e.waitsFor !== null || e.startedBy !== null || e.waitsForClass !== null || seen.has(e.subject)) continue;
      seen.add(e.subject);
      out.push({ noteId: e.id, title: e.title, subject: names.get(e.subject) ?? e.subject, status: e.status });
    }
    return out;
  });

  return { sessions, changed };
}
