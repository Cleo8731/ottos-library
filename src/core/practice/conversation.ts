// Probing and re-teaching in Practice (PD-29 to PD-31). The same job and the same screens as Review's conversation (RD-37 to RD-40), given one
// practice item instead of ticked review rows: the statement, the learner's work, the hints, the judge's verdict, the skill's note and its place on
// the ladder. A conversation is a session of mode 'practice' in Review's tables, so its turns, its assessment and its re-teach are kept where
// Review keeps its own, and the latest assessment on a concept is read by Review's question writer and by Practice's item writer alike (PD-31).
//
// The assessment also picks the ladder's next step (PD-11, PD-30): it is applied to the entry when the assessment is kept (stay, step down, an
// earlier skill named weak; for a mastered entry a slip or "Back to rung N"), and the entry's next item (a variant of the item that was missed)
// is written when the conversation and the re-teach end, so it can use the assessment (PD-17, PD-19). Nothing is written for the entry before that.
import type { PlanUsage } from "../calls/plan-usage.ts";
import type { CallDeps } from "../calls/call.ts";
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import { logEvent } from "../events.ts";
import type { NoteStore } from "../notes/store.ts";
import { ConversationRunner } from "../review/conversation.ts";
import type { LadderNext, PracticeFacts, PracticeSource } from "../review/practice-seam.ts";
import { reteachById, reteachOf, unitViews } from "../review/reteach.ts";
import { assessmentOf, assessmentsAbout, assessmentText, saveReply, teachMeNow as endConversationNow, turnView, turnsOf } from "../review/probe.ts";
import type { PastAssessment } from "../../shared/review.ts";
import { sittingById } from "../review/sittings.ts";
import { studyDayOf } from "../study-day.ts";
import type { ConversationNow, ConversationView, ProbeReply, ReteachView } from "../../shared/probe.ts";
import type { ConversationEnd, ConversationLabel, PracticeConversationResult, PracticeConversationView, SavedConversation } from "../../shared/practice-conversation.ts";
import { finalForModel, type AnswerRecord } from "../../shared/answer-record.ts";
import type { HintRecord, JudgeRecord, PointView } from "../../shared/practice-item.ts";
import { isTestsRecord, testsText } from "./code-item.ts";
import { conversationById, conversationBySession, conversationFor, insertConversation, keepStepOf, markApplied, markBackTaken, markEnded, openConversation, type ConversationRow } from "./conversation-records.ts";
import { asksFinalAnswer } from "./answer-key.ts";
import { asTyped, figureAttachments, itemContext, pictureNoun, problemText, typedWhere, workAttachments } from "./item-context.ts";
import { attemptById, itemById, withdrawWaiting, type AttemptRow } from "./items.ts";
import { topRung } from "./ladder.ts";
import { latestChange } from "./regrades.ts";
import { applyLadderStep, backToRungAt, isListed, PracticeRefused } from "./rules.ts";
import { entriesOf, entryById, entryByKey, rungsOf, type EntryRow } from "./store.ts";
import { weakById, type NamedWeak } from "./weak.ts";
import { workOf } from "./work.ts";
import type { PracticeWriter } from "./writer-queue.ts";

const LABEL: Record<ConversationRow["label"], ConversationLabel> = { find: "Find what went wrong", teach: "Teach me" };

const RUNG_LINE: Record<string, string> = { plain: "plain", varied: "varied", harder: "harder", disguised: "disguised", mixed: "mixed" };

// ---- What a conversation is about -------------------------------------------------------------------------------

/** The skills of an entry's ladder rung kinds, as the assessment may name them weak: the skills before the entry (a capstone: every skill of its subject). */
function earlierSkills(db: StudyDb, entry: EntryRow): { key: string; title: string; rungs: string[] }[] {
  return entriesOf(db, entry.subject ?? "")
    .filter((e) => e.kind === "skill" && e.id !== entry.id && (entry.kind === "capstone" || e.position < entry.position))
    .map((e) => ({ key: e.key, title: e.title, rungs: rungsOf(db, e.sameAs ?? e.id).map((r) => r.kind) }));
}

/** The concepts an entry is about: a skill's own, or the skills a capstone needs (the ones with notes). */
function conceptsOf(db: StudyDb, entry: EntryRow): { noteId: string; title: string }[] {
  if (entry.kind === "skill") return entry.noteId === null ? [] : [{ noteId: entry.noteId, title: entry.title }];
  const subject = entry.subject ?? "";
  return entry.needs.flatMap((key) => {
    const skill = entryByKey(db, subject, key);
    return skill === null || skill.noteId === null ? [] : [{ noteId: skill.noteId, title: skill.title }];
  });
}

const percent = (score: number): string => `${Math.round(score * 100)}%`;

/** The rungs of a ladder in words: "1 plain, 2 varied, 3 harder". */
const rungWords = (kinds: readonly string[]): string => kinds.map((k, i) => `${i + 1} ${RUNG_LINE[k] ?? k}`).join(", ");

/** Everything the Teacher is told about the item, laid out in sections (PD-30). */
export function itemSections(db: StudyDb, conv: ConversationRow, attempt: AttemptRow): string[] {
  const item = itemById(db, attempt.itemId);
  const itemEntry = item === null ? null : entryById(db, item.entryId);
  const entry = entryById(db, conv.entryId);
  if (item === null || itemEntry === null || entry === null) return [];
  const c = item.content;
  const ctx = itemContext(db, item.id);
  const parts: string[] = [];
  const press = conv.label === "teach" ? 'The learner gave up on the item and pressed "Teach me".' : 'The learner pressed "Find what went wrong" on the result of the item.';
  parts.push(press);
  if (entry.id !== itemEntry.id) {
    const finding = conv.findingId === null ? null : weakById(db, conv.findingId);
    parts.push(
      "",
      `THE CONVERSATION IS ABOUT THE SKILL "${entry.title}"`,
      `The item belongs to the capstone "${itemEntry.title}", a whole piece of work that uses many skills. The judge found that the learner's work used the skill "${entry.title}" badly${finding === null ? "." : `: ${finding.why}`}`,
    );
  }
  const regrade = latestChange(attempt.regrades);
  const how = attempt.gaveUp ? "gave up (it counts as not yet)" : attempt.countedAs === "miss" ? "not yet" : attempt.countedAs === "assisted" ? "passed, but only with hints" : attempt.countedAs === "study" ? "passed after reading the note, which counts as study" : "passed";
  parts.push(
    "",
    "THE ITEM",
    `Skill: "${itemEntry.title}" in ${ctx?.subjectName ?? itemEntry.subject ?? ""}. The item was on rung ${attempt.rung} of ${ctx?.rungCount ?? 0} of its ladder${attempt.phase === "mastered" ? " (a mastered skill, kept up)" : ""}.`,
    `How it went: ${how}. ${attempt.verdict ?? ""}${regrade === null ? "" : " (the learner contested this and the verdict was changed in their favour)"}`,
    `The insight the item is built to teach: ${item.spec.insight}`,
    `Where it was done: ${c.workspace === "outside_site" ? "on an outside site, which checked the code itself" : c.workspace === "code_box" ? (isTestsRecord(attempt.tests) ? "in the app's code box, where the item's tests were run on the code in a sealed box (the results are below)" : "in the app's code box (the code was read, not run)") : c.workspace === "paper" ? "on paper, shown in photos or files, with words typed beside" : typedWhere(workOf(db, attempt.itemId))}.`,
    `The learner asked for ${attempt.hints !== null && Array.isArray(attempt.hints) ? attempt.hints.length : 0} hints${attempt.studied ? " and opened the skill's note" : ""}${attempt.minutes === null ? "" : `, and worked for about ${attempt.minutes} minutes`}.`,
    "",
    "THE PROBLEM",
    problemText(item),
  );
  if (c.reference !== null) {
    parts.push("", "THE REFERENCE SOLUTION (for you: see where the work went wrong; do not read it out)", c.reference);
    if (c.keyPoints.length > 0) parts.push("", "THE KEY POINTS OF A GOOD ANSWER", ...c.keyPoints.map((p, i) => `${i + 1}. ${p}`));
    if (c.answerKey !== null && c.answerKey.length > 0) parts.push("", `The answer key: ${c.answerKey.join(", ")}.`);
  }
  const work = (attempt.work ?? {}) as { code?: string; words?: string; images?: unknown[]; keyMatched?: boolean; finalBy?: string; finalAnswer?: string; finalRecord?: AnswerRecord };
  const judge = attempt.judge !== null && typeof attempt.judge === "object" && Array.isArray((attempt.judge as JudgeRecord).points) ? (attempt.judge as JudgeRecord) : null;
  parts.push("", "THE LEARNER'S WORK", (work.code ?? "").trim() === "" ? "(no text or code)" : asTyped(work.code ?? ""));
  if ((work.words ?? "").trim() !== "") parts.push("", "THE LEARNER'S WORDS AND WHAT THE SITE SAID", asTyped(work.words ?? ""));
  if ((work.images?.length ?? 0) > 0) parts.push("", `The learner added ${work.images?.length === 1 ? "a photo, screenshot or file" : `${work.images?.length} photos, screenshots or files`}; ${work.images?.length === 1 ? "it is" : "they are"} attached.`);
  if (attempt.outcomeReported !== null) parts.push("", `What the learner reported from the site: ${attempt.outcomeReported}.`);
  if (work.finalAnswer !== undefined) parts.push("", "THE LEARNER'S FINAL ANSWER (the work above is the work they showed)", work.finalAnswer.trim() === "" ? "(none)" : finalForModel(c.answerEditor, work.finalAnswer, work.finalRecord));
  // A final answer code could not settle was decided by the judge, by meaning (fair judging); one code was sure of matched or did not. A
  // contest that changed the verdict found the answer right, so the first decision, and where it said the work went wrong, are not told.
  if (regrade !== null && work.finalAnswer !== undefined) parts.push("", "After the learner's contest, the judge found the final answer right.");
  else if (work.finalBy === "judge" && judge?.final !== undefined) parts.push("", `The judge found the final answer ${judge.final.verdict}, reading it as ${judge.final.readAs}: ${judge.final.why}`);
  else if (work.keyMatched !== undefined) parts.push("", `The ${work.finalAnswer === undefined ? "answer" : "final answer"} was compared with the key by code: it ${work.keyMatched ? "matched" : "did not match"}.`);
  const hints = Array.isArray(attempt.hints) ? (attempt.hints as HintRecord[]) : [];
  if (hints.length > 0) {
    parts.push("", "THE HINTS THE LEARNER ASKED FOR (oldest first)");
    hints.forEach((h, i) => parts.push(h.kind === "nudge" ? `${i + 1}. They had no idea where to start. The first nudge: ${h.text}` : `${i + 1}. They wrote where they were stuck: ${h.stuck}\n   The hint they got: ${h.text}`));
  }
  const tests = attempt.tests;
  if (tests !== null) parts.push("", "THE TEST RESULTS (each test, hidden ones too: do not read a hidden test's input out to the learner)", isTestsRecord(tests) ? testsText(tests) : typeof tests === "string" ? tests : JSON.stringify(tests));
  const points: PointView[] = regrade?.points ?? judge?.points ?? [];
  if (points.length > 0) {
    // Work beside a final answer that the item does not mark is ticked only to see where a wrong answer went wrong.
    const unmarked = asksFinalAnswer(c) && !c.checks.includes("judge");
    const bar = work.finalAnswer !== undefined ? "the working needs 80%, and the final answer must be right" : "80% passes";
    parts.push("", unmarked ? "THE JUDGE'S TICKS OF THE WORK SHOWN (this work is not marked, so they count for nothing)" : `THE JUDGE'S VERDICT${attempt.score === null ? "" : `: ${percent(attempt.score)} of the key points (${bar})`}`);
    points.forEach((p, i) => parts.push(`${i + 1}. ${p.covered ? "Covered" : "Not covered"}: ${p.text}${p.why === "" ? "" : ` (${p.why})`}`));
  }
  if (regrade !== null) parts.push("", `The judge's reasons after the contest: ${regrade.reason}`);
  else if (judge !== null && judge.reasons !== "") parts.push("", `The judge's reasons: ${judge.reasons}`);
  if (regrade === null && judge?.wentWrong !== undefined && judge.wentWrong !== "") parts.push(`Where the judge found the work first went wrong: ${judge.wentWrong}`);
  if (regrade === null ? judge?.slower === true : regrade.slower) parts.push("The learner's approach was slower than the reference's.");
  if (judge?.yours != null) parts.push(`The learner's approach as the judge read it: time ${judge.yours.time}, space ${judge.yours.space}.`);
  const named = Array.isArray(attempt.weak) ? (attempt.weak as NamedWeak[]) : [];
  if (named.length > 0 && entry.id === itemEntry.id) {
    parts.push("", "THE SKILLS THE JUDGE NAMED AS USED BADLY IN THIS WORK");
    for (const n of named) parts.push(`- ${n.title} (rung ${n.rung}): ${n.why}`);
  }

  // The skill's place on its ladder, and what the assessment may choose (PD-11, PD-21, PD-30).
  const kinds = rungsOf(db, entry.id).map((r) => r.kind);
  const top = topRung(rungsOf(db, entry.id));
  parts.push("", `THE LADDER OF "${entry.title.toUpperCase()}"`, `Its rungs, in order: ${rungWords(kinds)}.`);
  if (entry.phase === "mastered") {
    parts.push("It is MASTERED: the learner passed its top rung, and it comes back for upkeep. This was an upkeep item. Choose slip, more_than_slip (and the rung Back to rung offers, 1 to " + top + ") or earlier_skill.");
  } else {
    parts.push(`The learner is CLIMBING it and stands on rung ${entry.rung} of ${top}. Choose stay, step_down (to a rung from 1 to ${Math.max(1, entry.rung - 1)}${entry.rung <= 1 ? ", which does not exist: they are on the first rung, so step_down is not possible" : ""}) or earlier_skill.`);
  }
  const skills = earlierSkills(db, entry);
  parts.push(skills.length === 0 ? "No earlier skill can be named: leave skills empty and do not choose earlier_skill." : "EARLIER SKILLS THE ASSESSMENT MAY NAME (key: name; its rungs)", ...skills.map((s) => `- ${s.key}: ${s.title}; ${s.rungs.length === 0 ? "rung 1 (its ladder is not planned yet)" : rungWords(s.rungs)}`));
  return parts;
}

/** The facts of a conversation (the PracticeSource the probe asks for); null when what it is about is gone. */
function factsOf(db: StudyDb, studyDir: string, sessionId: number): PracticeFacts | null {
  const conv = conversationBySession(db, sessionId);
  const attempt = conv === null ? null : attemptById(db, conv.attemptId);
  const entry = conv === null ? null : entryById(db, conv.entryId);
  if (conv === null || attempt === null || entry === null) return null;
  const top = topRung(rungsOf(db, entry.id));
  return {
    concepts: conceptsOf(db, entry),
    sections: itemSections(db, conv, attempt),
    ladder: { phase: entry.phase, rung: entry.phase === "mastered" ? top : entry.rung, rungKinds: rungsOf(db, entry.id).map((r) => r.kind), skills: earlierSkills(db, entry) },
    attachments: async () => {
      const item = itemById(db, attempt.itemId);
      return [...(item === null ? [] : await figureAttachments(db, studyDir, item)), ...(await workAttachments(studyDir, workOf(db, attempt.itemId), item === null ? "a screenshot" : pictureNoun(item.content.workspace)))];
    },
  };
}

// ---- The service ---------------------------------------------------------------------------------------------------------

export interface ConversationServiceDeps {
  db: StudyDb;
  studyDir: string;
  /** The notes, for the conversation and the re-teach to read and cite. */
  notes: NoteStore;
  clock?: Clock;
  /** The model-call settings; tests pass a fake `query`. The database, clock and usage are set here. */
  call?: Omit<CallDeps, "db" | "clock" | "usage">;
  /** The conversation and the re-teach follow the user's own press, so the usage stop does not hold them; Claude's own limit can still refuse them. */
  usage?: PlanUsage;
  /** The item writer: an entry's next item is written when its conversation ends, and a skill the assessment named weak has its waiting item written again. */
  writer: Pick<PracticeWriter, "afterResult">;
  /** Told when something the window shows changed on its own (a turn arrived, the ladder moved). */
  onChange?: () => void;
  /** Told when a conversation ended after the user studied in it, so the app can take a backup (PD-34). */
  onFinished?: () => void;
}

export class PracticeConversations {
  private readonly o: ConversationServiceDeps;
  private readonly clock: Clock;
  private readonly runner: ConversationRunner;

  constructor(options: ConversationServiceDeps) {
    this.o = options;
    this.clock = options.clock ?? systemClock;
    const source: PracticeSource = {
      facts: (sessionId) => factsOf(options.db, options.studyDir, sessionId),
      keepStep: (sessionId, step) => keepStepOf(options.db, sessionId, step),
      assessed: (sessionId) => this.applyStep(sessionId),
    };
    this.runner = new ConversationRunner({
      db: options.db,
      studyDir: options.studyDir,
      notes: options.notes,
      clock: this.clock,
      call: { ...options.call, ...(options.usage === undefined ? {} : { usage: options.usage }) },
      practice: source,
      ...(options.onChange === undefined ? {} : { onChange: options.onChange }),
    });
  }

  /** Resolves when nothing is running (tests wait on this). */
  idle(): Promise<void> {
    return this.runner.idle();
  }

  // ---- Starting ----------------------------------------------------------------------------------------------

  /**
   * "Find what went wrong" / "Teach me" on a result, or on a skill a capstone's result named weak (PD-30, PD-39). A conversation is started
   * once for each result and entry; pressing the button again opens it. Only one conversation is open at a time.
   */
  start(attemptId: number, findingId: number | null): PracticeConversationResult {
    const { db } = this.o;
    const attempt = attemptById(db, attemptId);
    if (attempt === null) return { ok: false, reason: "That result is not there any more." };
    let entryId = attempt.entryId;
    if (findingId !== null) {
      const finding = weakById(db, findingId);
      if (finding === null || finding.attemptId !== attemptId) return { ok: false, reason: "That finding is not there any more." };
      entryId = finding.entryId;
    } else if (attempt.countedAs !== "miss" && attempt.countedAs !== "assisted") {
      return { ok: false, reason: "Nothing went wrong in this result, so there is nothing to find." };
    }
    const entry = entryById(db, entryId);
    if (entry === null) return { ok: false, reason: "That skill is not there any more." };
    const kept = conversationFor(db, attemptId, entryId);
    if (kept !== null) {
      if (kept.endedAt !== null) return { ok: false, reason: "You finished that conversation already." };
      this.continue(kept.sessionId);
      return { ok: true, view: this.view() };
    }
    const waiting = openConversation(db);
    if (waiting !== null) {
      const about = entryById(db, waiting.entryId)?.title ?? "a skill";
      return { ok: false, reason: `Your conversation about ${about} is waiting: finish it before you start another. Its row on the Practice page opens it.` };
    }
    const conv = insertConversation(db, { attemptId, entryId, findingId, label: findingId === null && attempt.gaveUp ? "teach" : "find" }, this.clock);
    logEvent(db, "practice_conversation_started", { conversationId: conv.id, attemptId, entryId, label: conv.label }, this.clock);
    this.runner.startTurn(conv.sessionId);
    return { ok: true, view: this.view() };
  }

  // ---- What the window shows -----------------------------------------------------------------------------------

  /** The open conversation as it is now; none when no conversation is open. */
  view(): PracticeConversationView {
    const conv = openConversation(this.o.db);
    return conv === null ? { kind: "none" } : this.viewOf(conv);
  }

  private titleOf(conv: ConversationRow): string {
    return entryById(this.o.db, conv.entryId)?.title ?? "this skill";
  }

  private viewOf(conv: ConversationRow): PracticeConversationView {
    const { db } = this.o;
    const sitting = sittingById(db, conv.sessionId);
    if (sitting === undefined) return { kind: "none" };
    const title = this.titleOf(conv);
    const label = LABEL[conv.label];
    if (sitting.conversationEndedAt !== null) return { kind: "reteach", sessionId: conv.sessionId, title, label, reteach: this.reteachView(conv) };
    const turns = turnsOf(db, conv.sessionId);
    const run = this.runner.state(conv.sessionId);
    let now: ConversationNow;
    if (run !== undefined) now = run.failure === null ? { state: "writing", text: run.text } : { state: "stopped", notice: `${run.failure} Your conversation is saved.` };
    else now = turns.at(-1)?.reply === null ? { state: "reply" } : { state: "paused" };
    const conversation: ConversationView = {
      ticked: factsOf(db, this.o.studyDir, conv.sessionId)?.concepts.map((c) => ({ noteId: c.noteId, title: c.title, note: "" })) ?? [],
      turns: turns.map(turnView),
      now,
      intro: conv.label === "teach" ? `You gave up on a problem about ${title}, so the Teacher starts from how you would go about it, and then teaches it.` : `You asked what went wrong on a problem about ${title}. The Teacher talks it through with you, finds the cause, and then teaches it.`,
      leaveNote: "If you leave it, the conversation ends here and your next problem is written without it.",
    };
    return { kind: "conversation", sessionId: conv.sessionId, title, label, conversation };
  }

  private reteachView(conv: ConversationRow): ReteachView {
    const kept = reteachOf(this.o.db, conv.sessionId);
    if (kept !== undefined && kept.state === "written") return { state: "reading", reteachId: kept.id, units: unitViews(this.o.db, kept), unitAt: kept.unitAt, answers: kept.answers };
    const run = this.runner.state(conv.sessionId);
    const leaveNote = "If you leave it, the conversation ends here and your next problem is written with what was found.";
    if (run === undefined) return { state: "write", notice: null, leaveNote };
    return run.failure === null ? { state: "writing" } : { state: "write", notice: `${run.failure} Your conversation is saved.`, leaveNote };
  }

  // ---- The conversation and the re-teach ---------------------------------------------------------------------

  /** The conversation if it is at its first part (before the assessment), else null. */
  private talking(sessionId: number): ConversationRow | null {
    const conv = conversationBySession(this.o.db, sessionId);
    const sitting = sittingById(this.o.db, sessionId);
    return conv !== null && conv.endedAt === null && sitting !== undefined && sitting.mode === "practice" && sitting.step === "conversation" && sitting.conversationEndedAt === null ? conv : null;
  }

  reply(sessionId: number, turnNumber: number, reply: ProbeReply, thinking: string): PracticeConversationView {
    if (this.talking(sessionId) !== null && saveReply(this.o.db, sessionId, turnNumber, reply, thinking, this.clock)) {
      logEvent(this.o.db, "probe_replied", { sessionId, turnNumber, kind: reply.kind, mode: "practice" }, this.clock);
      this.runner.startTurn(sessionId);
    }
    return this.view();
  }

  /** A saved conversation taken up again (after a stop, or after the app was started again): the next turn is written. */
  continue(sessionId: number): PracticeConversationView {
    const turns = turnsOf(this.o.db, sessionId);
    if (this.talking(sessionId) !== null && turns.at(-1)?.reply !== null) this.runner.startTurn(sessionId);
    return this.view();
  }

  /** "Teach me now" (M20.2): the conversation ends, and the assessment and the re-teach are written from what was found so far. */
  teachMeNow(sessionId: number): PracticeConversationView {
    if (this.talking(sessionId) === null) return this.view();
    endConversationNow(this.o.db, sessionId, this.clock);
    this.runner.replaceWithReteach(sessionId);
    return this.view();
  }

  /** "Write my re-teach": a finished conversation whose re-teach is not written. */
  writeReteach(sessionId: number): PracticeConversationView {
    const conv = conversationBySession(this.o.db, sessionId);
    const sitting = sittingById(this.o.db, sessionId);
    if (conv !== null && conv.endedAt === null && sitting?.conversationEndedAt != null && reteachOf(this.o.db, sessionId) === undefined) this.runner.startReteach(sessionId);
    return this.view();
  }

  /**
   * "Leave it for now": the conversation ends where it is, and the entry's next item is written (with the assessment, if one was kept). A
   * re-teach already written stays unfinished and is not closed: nothing of Review's is closed by a Practice conversation.
   */
  leave(sessionId: number): PracticeConversationView {
    const conv = conversationBySession(this.o.db, sessionId);
    if (conv === null || conv.endedAt !== null) return this.view();
    this.runner.forget(sessionId);
    return this.end(conv, "left");
  }

  /** The end of the re-teach: it is kept as finished and the conversation ends. */
  finishReteach(reteachId: number): PracticeConversationView {
    const { db } = this.o;
    const kept = reteachById(db, reteachId);
    const conv = kept === undefined ? null : conversationBySession(db, kept.sessionId);
    if (kept === undefined || conv === null || conv.endedAt !== null || kept.state !== "written") return this.view();
    const at = this.clock();
    db.prepare("UPDATE reteaches SET state = 'finished', finished_at = ?, finished_study_day = ? WHERE id = ?").run(timestamp(at), studyDayOf(at), reteachId);
    logEvent(db, "reteach_finished", { sessionId: kept.sessionId, reteachId, units: kept.units.length, mode: "practice" }, this.clock);
    return this.end(conv, "finished");
  }

  private end(conv: ConversationRow, how: "finished" | "left"): PracticeConversationView {
    const { db } = this.o;
    markEnded(db, conv.id, how, this.clock);
    // An item written while the conversation was open was written without its assessment: it is written again if the user has not started it.
    withdrawWaiting(db, conv.entryId, "the conversation ended, so the next item is written with what it found", false);
    this.o.writer.afterResult(conv.entryId);
    logEvent(db, "practice_conversation_ended", { conversationId: conv.id, how }, this.clock);
    if (how === "finished") this.o.onFinished?.();
    this.o.onChange?.();
    return { kind: "end", end: this.endOf(conversationById(db, conv.id) as ConversationRow, how) };
  }

  /** The ladder's step as the end card says it, in words. */
  private endOf(conv: ConversationRow, how: "finished" | "left"): ConversationEnd {
    const { db } = this.o;
    const entry = entryById(db, conv.entryId) as EntryRow;
    const step = conv.step;
    const top = topRung(rungsOf(db, entry.id));
    const weak = (step?.skills ?? []).flatMap((s) => {
      const skill = entryByKey(db, entry.subject ?? "", s.skill);
      return skill === null ? [] : [{ title: skill.title, why: s.why, listed: isListed(skill) }];
    });
    return {
      title: entry.title,
      subject: entry.subject ?? "",
      entryId: entry.id,
      how,
      stepLine: step === null ? null : stepWords(step, entry, top, weak.map((w) => w.title)),
      back: conv.backRung === null ? null : { conversationId: conv.id, rung: conv.backRung, rungCount: top, taken: conv.backTakenAt !== null },
      weak,
    };
  }

  /** Back to rung N, offered when a mastered skill's assessment found more than a slip (PD-21, PD-30): the user takes it. */
  takeBack(conversationId: number): { ok: true } | { ok: false; reason: string } {
    const { db } = this.o;
    const conv = conversationById(db, conversationId);
    if (conv === null || conv.backRung === null) return { ok: false, reason: "There is no Back to rung offered here." };
    if (conv.backTakenAt !== null) return { ok: false, reason: "You sent it back already." };
    try {
      backToRungAt({ db, clock: this.clock }, conv.entryId, conv.backRung);
    } catch (e) {
      if (e instanceof PracticeRefused) return { ok: false, reason: e.message };
      throw e;
    }
    markBackTaken(db, conv.id, this.clock);
    // The item waiting for the old rung is withdrawn; the entry's next item is written for the rung it went back to.
    this.o.writer.afterResult(conv.entryId);
    this.o.onChange?.();
    return { ok: true };
  }

  // ---- The assessment's ladder step ---------------------------------------------------------------------------

  /** The assessment was kept: its ladder step is applied to the entry, once (PD-11, PD-30), and the skills it named weak are written for again. */
  private applyStep(sessionId: number): void {
    const { db } = this.o;
    const conv = conversationBySession(db, sessionId);
    const step = conv?.step;
    if (conv === null || conv.appliedAt !== null || step === null || step === undefined) return;
    const attempt = attemptById(db, conv.attemptId);
    if (attempt === null) return;
    // A skill a capstone's result named weak steps down from the rung the judge said its work failed at, not from the capstone's own.
    const finding = conv.findingId === null ? null : weakById(db, conv.findingId);
    const effect = applyLadderStep(
      { db, clock: this.clock },
      {
        entryId: conv.entryId,
        attemptId: conv.attemptId,
        missedRung: finding?.rung ?? attempt.rung,
        decision: step.decision,
        rung: step.rung,
        skills: step.skills.map((s) => ({ key: s.skill, rung: s.rung, why: s.why })),
      },
    );
    markApplied(db, conv.id, effect.backRung, this.clock);
    logEvent(db, "practice_ladder_step", { conversationId: conv.id, entryId: conv.entryId, decision: step.decision, rungBefore: effect.rungBefore, rungAfter: effect.rungAfter, weak: effect.weakEntryIds }, this.clock);
    for (const id of effect.weakEntryIds) this.o.writer.afterResult(id);
    this.o.onChange?.();
  }
}

/** What the end card says the assessment did to the ladder. */
function stepWords(step: LadderNext, entry: EntryRow, top: number, weak: readonly string[]): string {
  const said = step.reason.trim();
  let line: string;
  switch (step.decision) {
    case "stay":
      line = `You stay on rung ${entry.rung} of ${top}. Your next problem is a new one on the same idea, written with what was found. Each rung from here up to the one you missed needs two clean passes before you move up.`;
      break;
    case "step_down":
      line = `You step down to rung ${entry.rung} of ${top}. Each rung from there up to the one you missed needs two clean passes before you move up, and your next problem is for rung ${entry.rung}.`;
      break;
    case "earlier_skill":
      line = `The gap is in ${weak.length === 0 ? "an earlier skill" : weak.join(" and ")}. ${weak.length === 1 ? "It counts" : "They count"} in recent trouble now, and ${weak.length === 1 ? "its" : "their"} next ${weak.length === 1 ? "problem aims" : "problems aim"} at what was found. ${entry.phase === "mastered" ? "This skill stays as it is." : `You stay on rung ${entry.rung}.`}`;
      break;
    case "slip":
      line = "It looks like a slip. Nothing else changes, and the skill's upkeep goes on as FSRS schedules it.";
      break;
    case "more_than_slip":
      line = "It looks like more than a slip. You can send the skill back down the ladder with one click, or leave it where it is.";
      break;
  }
  return said === "" ? line : `${said} ${line}`;
}

/**
 * What the latest conversation found about an entry, as the item writer reads it (PD-31): for a skill, the latest assessment on its concept
 * (Review's and Practice's are one record); for a capstone, which has no concept, the latest assessment of a conversation about it.
 */
export function latestEntryAssessment(db: StudyDb, entry: Pick<EntryRow, "id" | "noteId">): PastAssessment | undefined {
  if (entry.noteId !== null) {
    // Review's assessments belong to the note. A Practice assessment belongs to the performance being practised.
    const rows = assessmentsAbout(db, entry.noteId);
    const other = db.prepare("SELECT 1 FROM practice_conversations WHERE session_id = ? AND entry_id <> ?");
    const latest = rows.find((a) => !other.get(a.sessionId, entry.id));
    if (!latest) return undefined;
    return { date: latest.studyDay, text: rows.filter((a) => a.sessionId === latest.sessionId).map(assessmentText).join("\n") };
  }
  const row = db.prepare("SELECT session_id FROM practice_conversations WHERE entry_id = ? AND step IS NOT NULL ORDER BY id DESC LIMIT 1").get(entry.id) as { session_id: number } | undefined;
  const found = row === undefined ? [] : assessmentOf(db, row.session_id);
  const first = found[0];
  return first === undefined ? undefined : { date: first.studyDay, text: found.map(assessmentText).join("\n") };
}

// ---- Home's card -------------------------------------------------------------------------------------------------------

/** The Practice conversation or re-teach that waits for the user, for Home's Practice card (PD-36); null when none does. */
export function savedConversation(db: StudyDb): SavedConversation | null {
  const conv = openConversation(db);
  if (conv === null) return null;
  const sitting = sittingById(db, conv.sessionId);
  if (sitting === undefined) return null;
  const title = entryById(db, conv.entryId)?.title ?? "a skill";
  if (sitting.conversationEndedAt === null) return { step: "conversation", title };
  return { step: reteachOf(db, conv.sessionId)?.state === "written" ? "reteach" : "write_reteach", title };
}
