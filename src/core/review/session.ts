// The Review sitting (RD-29 to RD-35, RD-31, RD-37 to RD-40): Review is one mode across all subjects, in fixed steps: the
// quiz, the review screen, then, for ticked rows, the probing conversation and the re-teach, then the end.
//
//   overview      reads the day without serving a question or recording an answers screen
//   start         saves the chosen part of the day's plan and begins preparation
//   resume        opens the saved step by id
//   the quiz      one question at a time; an answer is graded by code on submit and nothing is shown until the review
//                 screen (RD-30); Skip is neither a pass nor a miss and lowers the concept's target (RD-9);
//   the screen    one row for each concept answered, with the answers still open from earlier above (screen.ts);
//   Continue      with nothing ticked the sitting ends and the unticked misses close; with rows ticked the conversation
//                 starts at once (RD-35);
//   conversation  the Teacher's turns and the user's answers, each saved as it happens (probe.ts); it ends with the
//                 Teacher's assessment, or at "Teach me now";
//   re-teach      written once when the conversation ends, kept until finished (reteach.ts); Finish closes the rows it
//                 covers and ends the sitting (RD-40).
// The calls for the last two run in the background (conversation.ts); the window asks for the screen again as they go.
// A sitting keeps its questions and its step in `review_sessions`, so leaving only stops the window: opening Review
// again resumes at the step left. An answer counts on the study day its sitting began (RD-31).
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import { studyDayOf } from "../study-day.ts";
import type { CallDeps } from "../calls/call.ts";
import type { PlanUsage } from "../calls/plan-usage.ts";
import type { NoteStore } from "../notes/store.ts";
import type { ConversationNow, ConversationView, ProbeReply, ReteachView } from "../../shared/probe.ts";
import type { Answers } from "../../shared/lesson.ts";
import { gradeResponse, isResponseFor, type Question, type Response } from "../../shared/lesson.ts";
import type { StartReview, HomeReview, EndSummary, QuizBody, QuizQuestion, ReviewFailure, ReviewView, SkipResult } from "../../shared/review-session.ts";
import { answerQuestion, showQuestion, skipQuestion, unskipQuestion } from "./answers.ts";
import { closeUntickedRows, buildScreen, hasScreenContent, screenHasAnswer, setTick } from "./screen.ts";
import { skipOf } from "./goals.ts";
import { endSummary, extraRemainder, homeReview, todayState } from "./home.ts";
import { markKeyWrong } from "./key-wrong.ts";
import { questionFailures } from "./plan.ts";
import { missingQuestions, outOfDateQuestions } from "./freshness.ts";
import { currentWork } from "../teach/waiting-work.ts";
import { currentReviewQuestion, reviewQuestionRow, setReviewQuestionState } from "./question-store.ts";
import { ConversationRunner } from "./conversation.ts";
import { saveReply, teachMeNow as endConversationNow, tickedRowsOf, turnsOf, turnView } from "./probe.ts";
import { finishReteach, reteachById, reteachOf, saveReteachProgress, unitViews } from "./reteach.ts";
import type { QuestionQueue } from "./queue.ts";
import { loadConceptInfos, reviewTarget, targetInputs } from "./schedule.ts";
import { openSitting, resultOf, sittingById, waitingIn, type SittingEnd, type SittingRow, type SittingStep } from "./sittings.ts";
import { backToNormal, effectiveTarget, seeMoreOften, skipConcept, undoSkip as undoTargetSkip } from "./targets.ts";
import { factorsOf, loadTimingFit, plannedMinutes } from "./timing.ts";

export interface SessionDeps {
  db: StudyDb;
  studyDir: string;
  queue: QuestionQueue;
  /** The notes, for the conversation and the re-teach to read and cite. */
  notes: NoteStore;
  /** The model-call settings for the conversation and the re-teach; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  /** The user's plan usage. The conversation and the re-teach follow the user's own press, so the usage stop does not hold them; Claude's own limit can still refuse them (RD-47). */
  usage?: PlanUsage;
  clock?: Clock;
  /** Told when something the window shows changed on its own (a question was written, a turn arrived). */
  onChange?: () => void;
  /** Told when a sitting ends after the user studied in it, so the app can take a backup (PD-34): the way a finished lesson does. */
  onSittingFinished?: (sessionId: number) => void;
}

/** The quiz's body for a question: the words the user needs, never the key or the feedback (RD-30). */
export function quizBodyOf(question: Question): QuizBody {
  const body = question.body;
  switch (body.format) {
    case "pick":
      return { format: "pick", options: body.options.map((o) => ({ id: o.id, text: o.text })) };
    case "select_all":
      return { format: "select_all", items: body.items.map((i) => ({ id: i.id, text: i.text })) };
    case "order":
      return { format: "order", pieces: body.pieces.map((p) => ({ id: p.id, text: p.text })) };
    case "match":
      return { format: "match", left: body.left.map((l) => ({ id: l.id, text: l.text })), right: body.right.map((r) => ({ id: r.id, text: r.text })) };
  }
}

type Served = { kind: "question"; answerId: number; noteId: string; questionId: number | null; count: number } | { kind: "waiting" } | { kind: "none" };

export class ReviewSessions {
  private readonly o: SessionDeps;
  private readonly clock: Clock;
  /** The questions being written for this opening, so the quiz can show "Writing question 1 of 5" and wait for a rewrite. */
  private prep: { total: number; done: number; outstanding: Set<string> } | null = null;
  private readonly running = new Set<Promise<unknown>>();
  /** The conversation's and the re-teach's calls, which run in the background (conversation.ts). */
  private readonly runner: ConversationRunner;

  constructor(options: SessionDeps) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    this.runner = new ConversationRunner({
      db: options.db,
      studyDir: options.studyDir,
      notes: options.notes,
      clock: this.clock,
      call: { ...options.call, ...(options.usage === undefined ? {} : { usage: options.usage }) },
      ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
      onAssessed: (noteIds) => this.assessed(noteIds),
    });
  }

  /**
   * A conversation found something about these concepts: a question already waiting for one is written again with it (the
   * writer reads the latest assessment, RD-24). A question the user has seen stays as it is. The queue does the writing, in
   * the background and held by the usage stop; an opening writes what is still missing.
   */
  private assessed(noteIds: readonly string[]): void {
    for (const id of noteIds) {
      const waiting = currentReviewQuestion(this.o.db, id);
      if (waiting?.state === "ready") setReviewQuestionState(this.o.db, waiting.id, "replaced");
    }
    this.o.queue.enqueue(noteIds);
  }

  private get home() {
    return { db: this.o.db, studyDir: this.o.studyDir, clock: this.clock, queue: this.o.queue, runner: this.runner };
  }

  /** Resolves when the questions being written for an opening are done (tests wait on this). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running]);
    await this.runner.idle();
  }

  // ---- Opening ----------------------------------------------------------------------------

  overview(): HomeReview {
    this.closeStaleQuizzes();
    return homeReview(this.home);
  }

  /**
   * The questions that could not be written today, for each course that has one. A question of several courses is with the first of
   * them alone, so it is one notification. Today's plan is worked out only when a question failed.
   */
  failures(): ReadonlyMap<string, ReviewFailure> {
    const found = new Map<string, ReviewFailure>();
    if (questionFailures(this.o.db, studyDayOf(this.clock())).size === 0) return found;
    const told = new Set<string>();
    for (const { code, failure } of todayState(this.home).overview.courses) {
      const ids = failure?.ids.filter((id) => !told.has(id)) ?? [];
      if (failure === null || ids.length === 0) continue;
      for (const id of ids) told.add(id);
      found.set(code, { ...failure, ids });
    }
    return found;
  }

  /** Save the choice and prepare it even if the learner leaves before the window receives its id. */
  start(choice: StartReview): number | null {
    this.closeStaleQuizzes();
    const { db } = this.o;
    const { studyDay, courseCode, kind, keepGoing, continueId } = choice;
    if (studyDay !== studyDayOf(this.clock()) || openSitting(db)) return null;
    const day = todayState(this.home);
    const { ids, more, figures } = day.choice(courseCode);
    if (!day.overview.minutesSet) return null;
    let queue: string[];
    if (kind === "earlier") {
      if (!figures.earlier || ids.length) return null;
      queue = [];
    } else if (kind === "extra") {
      if (continueId !== undefined) {
        const previous = sittingById(db, continueId);
        if (!previous || previous.courseCode !== courseCode) return null;
        queue = extraRemainder(previous, studyDay, more);
      } else {
        if (!figures.canKeepGoing || keepGoing === undefined) return null;
        queue = keepGoing === "all" ? more : more.slice(0, keepGoing);
      }
    } else queue = ids;
    if (kind !== "earlier" && !queue.length) return null;
    const step = kind === "earlier" ? "review" : "quiz";
    const saved = db.prepare("INSERT INTO review_sessions (study_day, began_at, step, queue, course_code, kind) VALUES (?, ?, ?, ?, ?, ?)")
      .run(studyDay, timestamp(this.clock()), step, JSON.stringify(queue), courseCode, kind);
    const sessionId = Number(saved.lastInsertRowid);
    logEvent(db, "review_sitting_started", { sessionId, questions: queue.length, kind, courseCode }, this.clock);
    this.prep = null;
    this.prepare(queue);
    this.o.onChange?.();
    return sessionId;
  }

  resume(sessionId: number): ReviewView {
    this.closeStaleQuizzes();
    const sitting = openSitting(this.o.db);
    if (sitting?.id !== sessionId) return { kind: "overview" };
    if (sitting.step === "quiz") this.prepare(waitingIn(this.o.db, sitting).unshown);
    if (sitting.step === "review") this.o.db.prepare("UPDATE review_sessions SET screen_opened_at = NULL WHERE id = ?").run(sessionId);
    return this.view(sessionId);
  }

  /** Only a window displaying this sitting may ask for its next question. */
  view(sessionId?: number): ReviewView {
    const sitting = openSitting(this.o.db);
    if (!sitting || (sessionId !== undefined && sitting.id !== sessionId)) return { kind: "overview" };
    return this.viewOf(sitting);
  }

  summary(sessionId: number): EndSummary | null {
    const sitting = sittingById(this.o.db, sessionId);
    return sitting?.mode === "review" && sitting.step === "ended" ? endSummary(this.home, sessionId) : null;
  }

  async retry(courseCode: string | null): Promise<void> {
    const { figures } = todayState(this.home).choice(courseCode);
    if (!figures.failure) return;
    const ids = figures.failure.ids.filter((id) => this.o.queue.stateOf(id) !== "writing");
    const writing = this.o.queue.tryAgain(ids, () => this.o.onChange?.());
    this.o.onChange?.();
    await writing.finally(() => this.o.onChange?.());
  }

  /** A quiz left unfinished on an earlier study day is closed: its unanswered questions go back to scheduling and its misses are carried (RD-31). */
  private closeStaleQuizzes(): void {
    const { db } = this.o;
    const today = studyDayOf(this.clock());
    const stale = db.prepare("SELECT id FROM review_sessions WHERE step = 'quiz' AND mode = 'review' AND study_day < ?").all(today) as { id: number }[];
    for (const { id } of stale) {
      const shown = db.prepare("SELECT question_id FROM review_answers WHERE session_id = ? AND outcome = 'shown' AND question_id IS NOT NULL").all(id) as { question_id: number }[];
      for (const s of shown) if (reviewQuestionRow(db, s.question_id)?.state === "served") setReviewQuestionState(db, s.question_id, "ready");
      this.end(id, "closed_unfinished");
      this.o.queue.enqueue(this.answeredNotes(id));
      logEvent(db, "review_quiz_closed", { sessionId: id }, this.clock);
    }
  }

  /**
   * Writes the questions of these concepts that are out of date or missing, now and past the usage stop because the
   * user pressed (RD-27), a few at a time. The quiz starts as soon as the first is ready.
   */
  private prepare(noteIds: readonly string[]): void {
    const { db } = this.o;
    const today = studyDayOf(this.clock());
    const failed = new Set(questionFailures(db, today).keys());
    const stale = outOfDateQuestions(db, this.o.studyDir, noteIds).filter((s) => !failed.has(s.noteId)).map((s) => s.noteId);
    const todo = [...new Set([...stale, ...missingQuestions(db, noteIds, failed)])];
    const fresh = todo.filter((id) => this.prep?.outstanding.has(id) !== true);
    if (fresh.length === 0) return;
    const prep = (this.prep ??= { total: 0, done: 0, outstanding: new Set() });
    prep.total += fresh.length;
    for (const id of fresh) prep.outstanding.add(id);
    const job: Promise<unknown> = this.o.queue
      .prepareForOpening(noteIds, (outcome) => {
        if (prep.outstanding.delete(outcome.noteId)) prep.done += 1;
        this.o.onChange?.();
      })
      .catch((e: unknown) => logEvent(db, "review_prepare_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
      .finally(() => {
        this.running.delete(job);
        // Whatever did not report (a concept that no longer needs a question) stops being waited for.
        for (const id of fresh) prep.outstanding.delete(id);
        if (prep.outstanding.size === 0 && this.prep === prep) this.prep = null;
        this.o.onChange?.();
      });
    this.running.add(job);
  }

  // ---- What each step shows -----------------------------------------------------------------

  private viewOf(sitting: SittingRow): ReviewView {
    if (sitting.step === "quiz") return this.quizView(sitting);
    if (sitting.step === "review") return this.reviewView(sitting);
    return this.conversationStepView(sitting);
  }

  private quizView(sitting: SittingRow): ReviewView {
    const { db } = this.o;
    const served = this.serve(sitting);
    if (served.kind === "waiting") return { kind: "writing", sessionId: sitting.id, done: this.prep?.done ?? 0, total: Math.max(this.prep?.total ?? 0, 1) };
    if (served.kind === "none") return this.finishQuiz(sitting);
    const stored = served.questionId === null ? undefined : reviewQuestionRow(db, served.questionId);
    if (stored === undefined || served.questionId === null) {
      // A shown question whose row is gone cannot be asked; it is skipped without a mark on the concept.
      skipQuestion(db, served.answerId, this.clock);
      return this.quizView(sitting);
    }
    const info = loadConceptInfos(db, served.noteId).get(served.noteId);
    const inputs = targetInputs(db, sitting.studyDay);
    const target = info === undefined ? null : reviewTarget(inputs, info);
    const question: QuizQuestion = {
      answerId: served.answerId,
      questionId: served.questionId,
      noteId: served.noteId,
      title: info?.title ?? served.noteId,
      subject: inputs.subjects.get(sitting.courseCode ?? "")?.name ?? target?.course.name ?? inputs.subjects.get(info?.subject ?? "")?.name ?? "",
      stem: stored.written.question.stem,
      body: quizBodyOf(stored.written.question),
    };
    const { answered, skipped } = resultOf(db, sitting.id);
    return {
      kind: "quiz",
      sessionId: sitting.id,
      number: answered + skipped + 1,
      total: answered + skipped + served.count,
      question,
      corner: skipOf(target),
    };
  }

  /**
   * The next question (RD-14, RD-22, RD-27): one shown and not answered comes first at no extra charge; then the
   * sitting's questions in their order. A concept whose question is being written or rewritten is passed over and
   * takes its place as soon as it is ready; one whose question could not be written is left out (RD-28).
   */
  private serve(sitting: SittingRow): Served {
    const { db } = this.o;
    const day = sitting.studyDay;
    const { shown: [shown], unshown, count } = waitingIn(db, sitting);
    if (shown !== undefined) return { kind: "question", answerId: shown.id, noteId: shown.note_id, questionId: shown.question_id, count };

    let waiting = false;
    for (const noteId of unshown) {
      const waitingFor = this.prep?.outstanding.has(noteId) === true;
      const stored = currentReviewQuestion(db, noteId);
      if (stored !== undefined && !waitingFor) {
        // A later question may have lost a claim while the learner was answering the first.
        if (stored.state === "ready" && !currentWork(db, this.o.studyDir, "review_questions", stored.id)) {
          this.prepare([noteId]);
          waiting = true;
          continue;
        }
        const info = loadConceptInfos(db, noteId).get(noteId);
        const target = info === undefined ? null : reviewTarget(targetInputs(db, day), info);
        const factors = factorsOf(stored.written.question, target?.course.code ?? info?.subject ?? noteId.replace(/-\d+$/, ""), info?.depth ?? "Understand");
        const minutes = plannedMinutes(loadTimingFit(db, day), factors);
        const answerId = showQuestion(db, { noteId, questionId: stored.id, sessionId: sitting.id, studyDay: day, minutes, factors, extra: sitting.kind === "extra" }, this.clock);
        setReviewQuestionState(db, stored.id, "served");
        return { kind: "question", answerId, noteId, questionId: stored.id, count };
      }
      if (waitingFor || this.o.queue.isBusy(noteId)) waiting = true;
    }
    return waiting ? { kind: "waiting" } : { kind: "none" };
  }

  // ---- The quiz's actions ---------------------------------------------------------------------

  /** Submits the answer to the question shown (RD-30). Code grades it now; nothing about the grade goes back to the window. */
  submit(answerId: number, response: Response): ReviewView {
    const { db } = this.o;
    const sitting = openSitting(db);
    const row = sitting?.step === "quiz" ? waitingIn(db, sitting).shown[0] : undefined;
    if (!sitting || row?.id !== answerId) throw new Error("This question is not open.");
    const stored = row.question_id === null ? undefined : reviewQuestionRow(db, row.question_id);
    if (stored === undefined) throw new Error(`Question ${answerId} has no stored question.`);
    const question = stored.written.question;
    if (!isResponseFor(question, response)) throw new Error("The answer does not fit the question.");
    const graded = gradeResponse(question, response);
    const outcome = graded.idk ? "idk" : graded.correct ? "pass" : "miss";
    // A question carried from an earlier sitting of the day is answered in this one.
    db.prepare("UPDATE review_answers SET session_id = ? WHERE id = ?").run(sitting.id, answerId);
    answerQuestion(db, answerId, { outcome, response, ...(outcome === "miss" && response.kind === "pick" ? { wrongChoice: response.choice } : {}) }, this.clock);
    setReviewQuestionState(db, stored.id, "answered");
    return this.viewOf(sitting);
  }

  /** Skip (RD-9, RD-30): neither a pass nor a miss. The concept's target is lowered, it is out for the rest of the day, and its question waits unseen. */
  skip(answerId: number): SkipResult {
    const { db } = this.o;
    const sitting = openSitting(db);
    const row = sitting?.step === "quiz" ? waitingIn(db, sitting).shown[0] : undefined;
    if (!sitting || row?.id !== answerId) throw new Error("This question is not open.");
    db.prepare("UPDATE review_answers SET session_id = ? WHERE id = ?").run(sitting.id, answerId);
    skipQuestion(db, answerId, this.clock);
    const info = loadConceptInfos(db, row.note_id).get(row.note_id);
    const merged = info === undefined ? null : reviewTarget(targetInputs(db, sitting.studyDay), info);
    const target = merged === null ? null : effectiveTarget(merged.base, skipConcept(db, row.note_id, merged.base, this.clock));
    if (row.question_id !== null && reviewQuestionRow(db, row.question_id)?.state === "served") setReviewQuestionState(db, row.question_id, "ready");
    logEvent(db, "review_skipped", { answerId, noteId: row.note_id }, this.clock);
    const title = info?.title ?? row.note_id;
    return { view: this.viewOf(sitting), skipped: { answerId, noteId: row.note_id, title, target } };
  }

  /** Undo after a Skip: the target is as it was and the question is asked again. */
  undoSkip(answerId: number): ReviewView {
    const { db } = this.o;
    const row = db.prepare("SELECT note_id, question_id, session_id FROM review_answers WHERE id = ? AND outcome = 'skipped'").get(answerId) as
      { note_id: string; question_id: number | null; session_id: number } | undefined;
    const sitting = row && sittingById(db, row.session_id);
    const active = openSitting(db);
    if (!row || !sitting || sitting.mode !== "review" || (active && active.id !== sitting.id) ||
        (sitting.step !== "quiz" && sitting.step !== "review" && sitting.endedHow !== "nothing_asked") ||
        sitting.studyDay !== studyDayOf(this.clock())) return { kind: "overview" };
    if (unskipQuestion(db, answerId)) {
      undoTargetSkip(db, row.note_id, this.clock);
      if (row.question_id !== null) setReviewQuestionState(db, row.question_id, "served");
      this.screenLeft(sitting.id);
      db.prepare("UPDATE review_sessions SET step = 'quiz', quiz_ended_at = NULL, ended_at = NULL, ended_how = NULL WHERE id = ?").run(sitting.id);
      logEvent(db, "review_skip_undone", { answerId, noteId: row.note_id }, this.clock);
    }
    return this.view(sitting.id);
  }

  /** The corner notice's "Back to normal": the concept's target is its subject's again, from the answer given right after (K-4). */
  cornerBackToNormal(noteId: string): void {
    backToNormal(this.o.db, noteId, this.clock);
    logEvent(this.o.db, "skip_back_to_normal", { noteId, from: "quiz" }, this.clock);
  }

  /** The corner notice's "See it more often again". */
  cornerSeeMoreOften(noteId: string): void {
    seeMoreOften(this.o.db, noteId, this.clock);
    logEvent(this.o.db, "skip_see_more_often", { noteId, from: "quiz" }, this.clock);
  }

  // ---- The ends of the quiz and the review screen ---------------------------------------------------

  /** Leave an untouched quiz without showing earlier answers. Otherwise the rest of the plan waits while the learner reads. */
  finishForNow(sessionId: number): ReviewView {
    const sitting = openSitting(this.o.db);
    if (sitting?.id !== sessionId || sitting.step !== "quiz") return { kind: "overview" };
    const { answered, skipped } = resultOf(this.o.db, sessionId);
    if (!answered && !skipped) {
      this.end(sessionId, "nothing_asked");
      this.o.onChange?.();
      return { kind: "overview" };
    }
    return this.finishQuiz(sitting);
  }

  /**
   * The quiz is over, whether the user ended it or it ran out: the concepts it asked get their next question written
   * ahead (RD-23), and the review screen opens when there is anything to show.
   */
  private finishQuiz(sitting: SittingRow): ReviewView {
    const { db } = this.o;
    db.prepare("UPDATE review_sessions SET quiz_ended_at = ? WHERE id = ?").run(timestamp(this.clock()), sitting.id);
    this.o.queue.enqueue(this.answeredNotes(sitting.id));
    if (!hasScreenContent(db, sitting.id)) {
      this.end(sitting.id, "nothing_asked");
      return { kind: "end", end: endSummary(this.home, sitting.id) };
    }
    this.setStep(sitting.id, "review");
    logEvent(db, "review_quiz_ended", { sessionId: sitting.id, answered: resultOf(db, sitting.id).answered }, this.clock);
    return this.viewOf(sittingById(db, sitting.id) as SittingRow);
  }

  private answeredNotes(sessionId: number): string[] {
    return (this.o.db.prepare("SELECT DISTINCT note_id FROM review_answers WHERE session_id = ? AND outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0").all(sessionId) as { note_id: string }[]).map((r) => r.note_id);
  }

  private reviewView(sitting: SittingRow): ReviewView {
    const { db } = this.o;
    const screen = buildScreen(db, sitting.id, this.clock);
    // The screen's reading time is study time outside the day's limit (RD-32).
    if (sitting.screenOpenedAt === null) db.prepare("UPDATE review_sessions SET screen_opened_at = ? WHERE id = ?").run(timestamp(this.clock()), sitting.id);
    return { kind: "review", sessionId: sitting.id, screen };
  }

  /** The window stopped showing the review screen: its reading time so far is added to the sitting's. */
  screenLeft(sessionId: number): void {
    const sitting = sittingById(this.o.db, sessionId);
    if (sitting === undefined || sitting.screenOpenedAt === null) return;
    const seconds = Math.max(0, (this.clock().getTime() - Date.parse(sitting.screenOpenedAt)) / 1000);
    this.o.db.prepare("UPDATE review_sessions SET screen_seconds = screen_seconds + ?, screen_opened_at = NULL WHERE id = ?").run(seconds, sessionId);
  }

  /** The row's Unclear tick and note. */
  setTick(sessionId: number, noteId: string, ticked: boolean, note: string): void {
    const sitting = openSitting(this.o.db);
    if (sitting?.step !== "review" || sitting.id !== sessionId) return;
    setTick(this.o.db, sessionId, noteId, ticked, note, this.clock);
  }

  /** "The key is wrong" (RD-36): the answer comes out of the record, and a fresh question is written in the background. */
  keyIsWrong(sessionId: number, answerId: number, line: string): ReviewView {
    const active = openSitting(this.o.db);
    if (active?.id !== sessionId || active.step !== "review" || !screenHasAnswer(this.o.db, sessionId, answerId)) return { kind: "overview" };
    const result = markKeyWrong(this.o.db, answerId, line, sessionId, this.clock);
    if (result !== null) {
      // The user pressed, so the rewrite runs past the usage stop; the window is not held up by the minute it takes.
      const job: Promise<unknown> = this.o.queue
        .rewriteAfterKeyWrong(result.noteId)
        .catch((e: unknown) => logEvent(this.o.db, "review_prepare_failed", { error: e instanceof Error ? e.message : String(e) }, this.clock))
        .finally(() => {
          this.running.delete(job);
          this.o.onChange?.();
        });
      this.running.add(job);
    }
    return this.view(sessionId);
  }

  /**
   * Continue (RD-35). With nothing ticked, the sitting ends and the unticked misses close. With rows ticked, they are kept
   * as the conversation's rows, the unticked misses close, and the Teacher's first turn starts at once (RD-37).
   */
  continueReview(sessionId: number): ReviewView {
    const { db } = this.o;
    const sitting = sittingById(db, sessionId);
    if (sitting === undefined || sitting.mode !== "review" || sitting.step !== "review") return { kind: "overview" };
    this.screenLeft(sessionId);
    const ticked = closeUntickedRows(db, sessionId, this.clock);
    logEvent(db, "review_continued", { sessionId, ticked: ticked.length }, this.clock);
    if (ticked.length === 0) {
      this.end(sessionId, "continued");
      return { kind: "end", end: endSummary(this.home, sessionId) };
    }
    db.prepare("UPDATE review_sessions SET ticked_rows = ? WHERE id = ?").run(JSON.stringify(ticked), sessionId);
    this.setStep(sessionId, "conversation");
    this.runner.startTurn(sessionId);
    return this.viewOf(sittingById(db, sessionId) as SittingRow);
  }

  // ---- The conversation and the re-teach (RD-37 to RD-40, RD-48) ----------------------------------

  /** The sitting if it is in the conversation (its part before the assessment), else undefined. */
  private talking(sessionId: number): SittingRow | undefined {
    const sitting = sittingById(this.o.db, sessionId);
    return sitting !== undefined && sitting.mode === "review" && sitting.step === "conversation" && sitting.conversationEndedAt === null ? sitting : undefined;
  }

  private conversationStepView(sitting: SittingRow): ReviewView {
    if (sitting.conversationEndedAt !== null) return { kind: "reteach", sessionId: sitting.id, reteach: this.reteachView(sitting) };
    const { db } = this.o;
    const turns = turnsOf(db, sitting.id);
    const run = this.runner.state(sitting.id);
    let now: ConversationNow;
    if (run !== undefined) now = run.failure === null ? { state: "writing", text: run.text } : { state: "stopped", notice: `${run.failure} Your conversation is saved.` };
    else now = turns.at(-1)?.reply === null ? { state: "reply" } : { state: "paused" };
    const conversation: ConversationView = {
      ticked: (tickedRowsOf(db, sitting.id) ?? []).map((t) => ({ noteId: t.noteId, title: t.title, note: t.note })),
      turns: turns.map(turnView),
      now,
    };
    return { kind: "conversation", sessionId: sitting.id, conversation };
  }

  private reteachView(sitting: SittingRow): ReteachView {
    const kept = reteachOf(this.o.db, sitting.id);
    if (kept !== undefined && kept.state === "written") return { state: "reading", reteachId: kept.id, units: unitViews(this.o.db, kept), unitAt: kept.unitAt, answers: kept.answers };
    const run = this.runner.state(sitting.id);
    if (run === undefined) return { state: "write", notice: null };
    return run.failure === null ? { state: "writing" } : { state: "write", notice: `${run.failure} Your conversation is saved.` };
  }

  /** The user's answer to the conversation's last turn; the Teacher's next turn is written at once. */
  probeReply(sessionId: number, turnNumber: number, reply: ProbeReply, thinking: string): ReviewView {
    const sitting = this.talking(sessionId);
    if (sitting === undefined) return { kind: "overview" };
    if (saveReply(this.o.db, sessionId, turnNumber, reply, thinking, this.clock)) {
      logEvent(this.o.db, "probe_replied", { sessionId, turnNumber, kind: reply.kind }, this.clock);
      this.runner.startTurn(sessionId);
    }
    return this.view(sessionId);
  }

  /** A saved conversation taken up again (after a stop, or after the app was started again): the next turn is written (RD-48). */
  probeContinue(sessionId: number): ReviewView {
    const turns = turnsOf(this.o.db, sessionId);
    if (this.talking(sessionId) !== undefined && turns.at(-1)?.reply !== null) this.runner.startTurn(sessionId);
    return this.view(sessionId);
  }

  /** "Teach me now" (M20.2): the conversation ends, and the re-teach is written from what was found so far. */
  teachMeNow(sessionId: number): ReviewView {
    if (this.talking(sessionId) === undefined) return { kind: "overview" };
    endConversationNow(this.o.db, sessionId, this.clock);
    this.runner.replaceWithReteach(sessionId);
    return this.view(sessionId);
  }

  /** "Write my re-teach": a finished conversation whose re-teach is not written (RD-40). */
  writeReteach(sessionId: number): ReviewView {
    const sitting = sittingById(this.o.db, sessionId);
    if (sitting !== undefined && sitting.mode === "review" && sitting.step === "conversation" && sitting.conversationEndedAt !== null && reteachOf(this.o.db, sessionId) === undefined) this.runner.startReteach(sessionId);
    return this.view(sessionId);
  }

  /**
   * "End conversation", and "Skip the re-teach", offered only while a call has stopped the step (RD-48): the sitting ends and its ticked
   * rows stay open, so they come back on the next review screen, ticked, with their notes (RD-35). A conversation left this way starts over then;
   * a re-teach that is already written is never left (it is kept until finished, RD-40).
   */
  leaveConversation(sessionId: number): ReviewView {
    const sitting = sittingById(this.o.db, sessionId);
    if (sitting === undefined || sitting.mode !== "review" || sitting.step !== "conversation" || this.runner.state(sessionId)?.failure == null) return this.view(sessionId);
    if (reteachOf(this.o.db, sessionId) !== undefined) return this.view(sessionId);
    this.runner.forget(sessionId);
    logEvent(this.o.db, "conversation_left", { sessionId }, this.clock);
    this.end(sessionId, "conversation_skipped");
    return { kind: "end", end: endSummary(this.home, sessionId) };
  }

  /** Where the user is in the re-teach, and what they answered in its practice questions. */
  saveReteachProgress(reteachId: number, unitAt: number, answers: Record<number, Answers>): void {
    saveReteachProgress(this.o.db, reteachId, unitAt, answers);
  }

  /** Finish at the end of the re-teach (RD-40): the rows it covers close and the sitting ends with its end card (RD-52). */
  finishReteach(reteachId: number): ReviewView {
    const kept = reteachById(this.o.db, reteachId);
    const sitting = kept === undefined ? undefined : sittingById(this.o.db, kept.sessionId);
    if (sitting?.mode === "review" && sitting.step === "ended") return { kind: "end", end: endSummary(this.home, sitting.id) };
    if (kept === undefined || sitting === undefined || sitting.mode !== "review" || sitting.step !== "conversation") return { kind: "overview" };
    const done = finishReteach(this.o.db, reteachId, this.clock);
    if (done === null) return this.view(sitting.id);
    this.end(done.sessionId, "continued");
    return { kind: "end", end: endSummary(this.home, done.sessionId) };
  }

  private setStep(sessionId: number, step: SittingStep): void {
    this.o.db.prepare("UPDATE review_sessions SET step = ? WHERE id = ?").run(step, sessionId);
  }

  private end(sessionId: number, how: SittingEnd): void {
    this.screenLeft(sessionId);
    this.o.db.prepare("UPDATE review_sessions SET step = 'ended', ended_at = ?, ended_how = ? WHERE id = ?").run(timestamp(this.clock()), how, sessionId);
    // A sitting the user finished (or left on purpose) has new answers to keep; one with nothing asked, or an old quiz closed on a later day, has none.
    if (how === "continued" || how === "conversation_skipped") this.o.onSittingFinished?.(sessionId);
  }
}
