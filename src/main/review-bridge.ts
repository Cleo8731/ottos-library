// Review's side of the bridge (RD-29 to RD-36, RD-43 to RD-45): the window asks, the sitting service answers. The window
// is not trusted to send only what the bridge promises, so every message is checked here; the core checks the rest.
// Review and Home are told when something they show changed on its own (a question was written).
import { ipcMain } from "electron";
import { handlePress, notifier } from "./press-bridge.ts";
import type { PlanUsage } from "../core/calls/plan-usage.ts";
import type { CodeChecking } from "../core/containers/code-tool.ts";
import type { StudyDb } from "../core/db.ts";
import type { NoteStore } from "../core/notes/store.ts";
import { dayPlanFor } from "../core/review/plan.ts";
import { heldMinutes } from "../core/review/answers.ts";
import { homeLessons } from "../shared/learn-next.ts";
import { goalProgress } from "../core/review/progress.ts";
import type { QuestionQueue } from "../core/review/queue.ts";
import { ReviewSessions } from "../core/review/session.ts";
import { studyDayOf } from "../core/study-day.ts";
import type { LearnList } from "../shared/learn.ts";
import type { Answers, Response } from "../shared/lesson.ts";
import type { ProbeReply } from "../shared/probe.ts";
import type { DayPlan } from "../shared/review.ts";
import { backupAfter } from "./backups.ts";
import { REVIEW_CHANNELS as CH, type GoalProgress, type HomeLesson, type HomeReview, type StartReview, type ReviewView, type SkipResult } from "../shared/review-session.ts";

const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const isNote = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]+-\d+$/.test(v);

function courseOf(value: unknown): string | null {
  if (value === null || (typeof value === "string" && value.length)) return value;
  throw new Error("No course was named.");
}

function choiceOf(value: unknown): StartReview {
  const { studyDay, courseCode, kind, keepGoing, continueId } = (value ?? {}) as Partial<StartReview>;
  if (typeof studyDay !== "string" || !kind || !["planned", "extra", "earlier"].includes(kind) ||
      (keepGoing !== undefined && keepGoing !== "all" && !isId(keepGoing)) ||
      (continueId !== undefined && !isId(continueId))) throw new Error("This review choice is unavailable.");
  return { studyDay, courseCode: courseOf(courseCode), kind,
    ...(keepGoing === undefined ? {} : { keepGoing }), ...(continueId === undefined ? {} : { continueId }) };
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
  const changed = notifier(CH.reviewChanged, 100);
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
  ipcMain.handle(CH.getReviewOverview, (): HomeReview => sessions.overview());
  handlePress(CH.startReview, (_e, choice: unknown) => sessions.start(choiceOf(choice)));
  handlePress(CH.resumeReview, (_e, id: unknown): ReviewView => isId(id) ? sessions.resume(id) : { kind: "overview" });
  ipcMain.handle(CH.getReviewView, (_e, id: unknown): ReviewView => isId(id) ? sessions.view(id) : { kind: "overview" });
  ipcMain.handle(CH.getReviewEnd, (_e, id: unknown) => isId(id) ? sessions.summary(id) : null);
  handlePress(CH.submitReviewAnswer, (_e, answerId: unknown, response: unknown): ReviewView => {
    if (!isId(answerId) || typeof response !== "object" || response === null) throw new Error("A question and an answer were not named.");
    return sessions.submit(answerId, response as Response);
  });
  handlePress(CH.skipReviewQuestion, (_e, answerId: unknown): SkipResult => {
    if (!isId(answerId)) throw new Error("No question was named.");
    return sessions.skip(answerId);
  });
  handlePress(CH.undoReviewSkip, (_e, answerId: unknown): ReviewView => {
    if (!isId(answerId)) throw new Error("No question was named.");
    return sessions.undoSkip(answerId);
  });
  handlePress(CH.cornerBackToNormal, (_e, noteId: unknown): void => {
    if (isNote(noteId)) sessions.cornerBackToNormal(noteId);
  });
  handlePress(CH.cornerSeeMoreOften, (_e, noteId: unknown): void => {
    if (isNote(noteId)) sessions.cornerSeeMoreOften(noteId);
  });
  handlePress(CH.finishQuizForNow, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.finishForNow(sessionId) : { kind: "overview" }));
  ipcMain.handle(CH.setReviewTick, (_e, sessionId: unknown, noteId: unknown, ticked: unknown, note: unknown): void => {
    if (isId(sessionId) && isNote(noteId) && typeof ticked === "boolean" && typeof note === "string") sessions.setTick(sessionId, noteId, ticked, note);
  });
  handlePress(CH.keyIsWrong, (_e, sessionId: unknown, answerId: unknown, line: unknown): ReviewView => {
    if (!isId(sessionId) || !isId(answerId)) return { kind: "overview" };
    return sessions.keyIsWrong(sessionId, answerId, typeof line === "string" ? line : "");
  });
  handlePress(CH.continueReview, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.continueReview(sessionId) : { kind: "overview" }));
  handlePress(CH.probeReply, (_e, sessionId: unknown, turnNumber: unknown, reply: unknown, thinking: unknown): ReviewView => {
    if (!isId(sessionId) || !isId(turnNumber) || typeof reply !== "object" || reply === null) return { kind: "overview" };
    return sessions.probeReply(sessionId, turnNumber, reply as ProbeReply, typeof thinking === "string" ? thinking : "");
  });
  handlePress(CH.probeContinue, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.probeContinue(sessionId) : { kind: "overview" }));
  handlePress(CH.teachMeNow, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.teachMeNow(sessionId) : { kind: "overview" }));
  handlePress(CH.writeReteach, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.writeReteach(sessionId) : { kind: "overview" }));
  ipcMain.handle(CH.saveReteachProgress, (_e, reteachId: unknown, unitAt: unknown, answers: unknown): void => {
    if (isId(reteachId) && typeof unitAt === "number" && typeof answers === "object" && answers !== null) sessions.saveReteachProgress(reteachId, unitAt, answers as Record<number, Answers>);
  });
  handlePress(CH.leaveConversation, (_e, sessionId: unknown): ReviewView => (isId(sessionId) ? sessions.leaveConversation(sessionId) : { kind: "overview" }));
  handlePress(CH.finishReteach, (_e, reteachId: unknown): ReviewView => (isId(reteachId) ? sessions.finishReteach(reteachId) : { kind: "overview" }));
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
  ipcMain.handle(CH.getHomeReview, (): HomeReview => sessions.overview());
  handlePress(CH.tryWritingAgain, (_e, code: unknown) => sessions.retry(courseOf(code)));
  ipcMain.handle(CH.getGoalProgress, (): GoalProgress[] => goalProgress(db, studyDayOf(new Date())));
  ipcMain.handle(CH.getReviewWhy, (): DayPlan | null => {
    const planned = dayPlanFor({ db, studyDir }, studyDayOf(new Date()));
    return planned.ready ? { ...planned.plan, extraMinutes: heldMinutes(db, planned.plan.studyDay, true) } : null;
  });
  ipcMain.handle(CH.getHomeLessons, (): HomeLesson[] => {
    return homeLessons(lessons().entries).map((e) => ({
      noteId: e.id, title: e.title, subject: e.subject, status: e.status,
      ...(e.courseCode === undefined ? {} : { courseCode: e.courseCode }),
      ...(e.neededFor === undefined ? {} : { neededFor: e.neededFor.title }),
      ...(e.noteToWrite === undefined ? {} : { noteToWrite: e.noteToWrite }),
    }));
  });

  return { sessions, changed };
}
