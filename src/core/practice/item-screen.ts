// What the item screen shows for an opened item (PD-24), and what the result screen shows after it (PD-28), worked out from the study
// record. Neither reads a model or changes anything.
import type { StudyDb } from "../db.ts";
import { BASIS_LABEL, answersWithCode, sourceLine, type ItemContent } from "../../shared/practice-lists.ts";
import { HIDDEN_SKILL_TITLE, type ImageView, type ItemScreen, type JudgeRecord, type PointView, type ReferenceState, type ResultView, type StudyNote, type WeakView, type WorkView } from "../../shared/practice-item.ts";
import type { ConversationOffer } from "../../shared/practice-conversation.ts";
import { asksFinalAnswer } from "./answer-key.ts";
import { isStructured, typedDrawing, type AnswerRecord } from "../../shared/answer-record.ts";
import { NOTATIONS } from "../../shared/notations.ts";
import { answerPictureIn } from "./item-context.ts";
import { conversationFor } from "./conversation-records.ts";
import { keptPartSet } from "../parts/store.ts";
import { codeBoxView, isTestsRecord, testsView } from "./code-item.ts";
import { attemptById, itemById, referenceByline, type AttemptRow, type ItemRow } from "./items.ts";
import { latestChange } from "./regrades.ts";
import { topRung } from "./ladder.ts";
import { siteNames, whereText } from "./lists.ts";
import { entryByKey, entryById, rungsOf, type EntryRow } from "./store.ts";
import { weakById, type NamedWeak } from "./weak.ts";
import { hasShownWork, imageViews, pagesOf, photosOf, workOf, type WorkRow } from "./work.ts";

/** The saved work as the window sees it; an item nobody has worked on has an empty one. */
export function workView(work: WorkRow | null): WorkView {
  return {
    seconds: work?.seconds ?? 0,
    studied: work?.studied ?? false,
    hints: work?.hints ?? [],
    code: work?.code ?? "",
    finalAnswer: work?.finalAnswer ?? "",
    finalRecord: work?.finalRecord ?? null,
    words: work?.words ?? "",
    images: imageViews(work?.images ?? []),
    ink: work?.ink ?? null,
    outcome: work?.outcome ?? null,
    minutes: work?.minutes ?? null,
    skipCheck: work?.skipCheck ?? false,
    reported: work?.reportedAt != null,
    judgeFailure: work?.judgeFailure ?? null,
    revealed: work?.revealedAt != null,
    ticks: work?.ticks ?? [],
  };
}

/** A design problem done on paper whose checks include the user's own ticks (PD-5 check 5): Done may be pressed (PD-27). */
export const offersTicks = (item: ItemRow): boolean => item.content.workspace === "paper" && item.content.checks.includes("ticks") && item.content.reference !== null && item.content.keyPoints.length > 0;

/** The notes the user may read with Study: the skill's own, or the notes of the skills a capstone needs. */
function studyNotes(db: StudyDb, entry: EntryRow): StudyNote[] {
  if (entry.kind !== "capstone") return entry.noteId === null ? [] : [{ id: entry.noteId, title: entry.title }];
  const subject = entry.subject ?? "";
  return entry.needs.flatMap((key) => {
    const skill = entryByKey(db, subject, key);
    return skill === null || skill.noteId === null ? [] : [{ id: skill.noteId, title: skill.title }];
  });
}

/**
 * A disguised or mixed rung asks the learner to recognise which method a problem needs, so its problem must not be headed by the skill's
 * name (Astra's answer-tools consult, 2026-12-18). The skill's name comes back on the result screen, once the work is handed in.
 */
const hidesSkill = (kind: string | undefined): boolean => kind === "disguised" || kind === "mixed";

/** The item screen for an opened item. */
export function itemScreen(db: StudyDb, entry: EntryRow, item: ItemRow): ItemScreen {
  const subject = entry.subject ?? "";
  const work = workOf(db, item.id);
  // The reference is sent only once Done was pressed, so the window never holds it while the user is still working.
  const reveal = offersTicks(item) && work?.revealedAt != null ? { reference: item.content.reference as string, byline: referenceByline(item), keyPoints: item.content.keyPoints } : null;
  const view = workView(work);
  // A code box opens with the item's starting file until the user has typed something of their own.
  const starter = item.content.workspace === "code_box" ? (item.content.code?.starter ?? "") : "";
  if (view.code === "" && starter !== "") view.code = starter;
  const rungs = rungsOf(db, entry.id);
  const asks = asksFinalAnswer(item.content);
  const marks = asks && item.content.checks.includes("judge");
  return {
    entryId: entry.id,
    itemId: item.id,
    subject,
    title: hidesSkill(rungs.find((r) => r.number === item.rung)?.kind) ? HIDDEN_SKILL_TITLE : entry.title,
    phase: entry.phase,
    rung: entry.rung,
    rungCount: topRung(rungs),
    workspace: item.content.workspace,
    codeAnswer: answersWithCode(item.content),
    where: whereText(item.content.workspace, item.content.url, siteNames(db)(subject)),
    minutes: item.content.minutes,
    name: item.content.name,
    url: item.content.url,
    statement: item.content.statement,
    ...(item.content.source == null ? {} : { source: sourceLine(item.content.source) }),
    ...(item.content.figure == null ? {} : { hasFigure: true }),
    ...(item.content.source?.as === "itself" && item.content.source.plain ? { plainStatement: true } : {}),
    hasNudge: item.content.nudge !== null,
    language: item.content.code?.language ?? null,
    exampleTests: item.content.code?.exampleTests ?? [],
    codeBox: codeBoxView(item.content),
    studyNotes: studyNotes(db, entry),
    offersTicks: offersTicks(item),
    asksFinalAnswer: asks,
    marksWork: marks,
    handIn: asks ? (item.content.handIn ?? null) : null,
    answerExample: asks ? (item.content.answerExample ?? null) : null,
    // The plain box needs no description; one of the app's own boxes opens with what the problem gives it.
    answerEditor: asks && item.content.answerEditor != null && item.content.answerEditor.kind !== "text" ? item.content.answerEditor : null,
    showWork: marks ? (item.content.showWork ?? null) : null,
    symbols: item.content.symbols ?? [],
    partSet: item.content.partSet == null ? null : keptPartSet(db, item.content.partSet),
    reveal,
    work: view,
  };
}

// ---- The result screen ---------------------------------------------------------------------------------------

/** The user's ticks as the attempt kept them with its work (PD-27); null when the work was not checked by ticks. */
function ticksOf(work: unknown): PointView[] | null {
  const ticks = (work as { ticks?: unknown } | null)?.ticks;
  return Array.isArray(ticks) ? (ticks as PointView[]) : null;
}

/** The state of the conversation about one attempt and entry. */
function startedOf(db: StudyDb, attemptId: number, entryId: number): "none" | "open" | "ended" {
  const c = conversationFor(db, attemptId, entryId);
  return c === null ? "none" : c.endedAt === null ? "open" : "ended";
}

/** The skills a capstone's judge named, with where each stands now (PD-39). */
function weakViews(db: StudyDb, attemptId: number, named: unknown): WeakView[] {
  if (!Array.isArray(named)) return [];
  return (named as NamedWeak[]).map((n) => {
    const skill = n.entryId === null ? null : entryById(db, n.entryId);
    const finding = n.findingId === null ? null : weakById(db, n.findingId);
    const open = finding !== null && finding.settledAt === null;
    return {
      canFind: skill !== null,
      found: skill === null ? "none" : startedOf(db, attemptId, skill.id),
      title: n.title,
      why: n.why,
      listed: n.entryId !== null,
      phase: skill?.phase ?? null,
      rung: n.rung,
      canGoBack: open && skill?.phase === "mastered",
      findingId: n.findingId,
      wentBack: finding?.settledHow === "back_to_rung",
    };
  });
}

/**
 * The pictures the attempt handed in, split into the handwritten pages (in page order, as the window shows them) and the photos and files
 * the user added. The attempt keeps only the files' paths, so the item's saved work says which of them are pages; its pictures stay after
 * the item is finished, so `getPracticeImage` still shows them.
 */
function handedIn(db: StudyDb, itemId: number, work: unknown): { handwritten: ImageView[]; added: ImageView[]; answer: ImageView | null; answerFile: string | undefined } {
  const files = Array.isArray((work as { images?: unknown } | null)?.images) ? ((work as { images: unknown[] }).images as string[]) : [];
  const kept = workOf(db, itemId)?.images.filter((i) => files.includes(i.file)) ?? [];
  const record = (work as { finalRecord?: AnswerRecord } | null)?.finalRecord ?? null;
  const answer = answerPictureIn({ images: kept, finalRecord: record });
  return { handwritten: imageViews(pagesOf(kept)), added: imageViews(photosOf(kept).filter((i) => i !== answer)), answer: answer === undefined ? null : (imageViews([answer])[0] ?? null), answerFile: answer?.file };
}

/** A drawn answer the attempt typed in its box's notation, with the notation's name; null for any other answer. */
function typedDrawingOf(c: ItemContent, work: unknown): ResultView["typedDrawing"] {
  const record = (work as { finalRecord?: AnswerRecord } | null)?.finalRecord ?? null;
  const typed = record !== null && isStructured(c.answerEditor) ? typedDrawing(record, c.answerEditor) : null;
  return typed === null ? null : { label: NOTATIONS[typed.notation].label, text: typed.text.trim() };
}

/** What the attempt handed in typed, as the result screen draws it: words, or code with its language; null when nothing was typed. */
function typedOf(c: ItemContent, work: unknown): ResultView["typed"] {
  const text = (work as { code?: unknown } | null)?.code;
  if (typeof text !== "string" || text.trim() === "") return null;
  if (c.workspace === "code_box") return { text, as: "code", language: c.code?.language ?? null };
  if (c.workspace === "outside_site" && answersWithCode(c)) return { text, as: "code", language: null };
  return { text, as: "text", language: null };
}

/** The words and the site's result typed for an outside problem; null when there are none. */
function wordsOf(work: unknown): string | null {
  const v = (work as { words?: unknown } | null)?.words;
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** The final answer an attempt kept with its work; null for an attempt made before items asked for one. */
function finalAnswerOf(work: unknown): string | null {
  const v = (work as { finalAnswer?: unknown } | null)?.finalAnswer;
  return typeof v === "string" ? v : null;
}

function isJudgeRecord(v: unknown): v is JudgeRecord {
  return typeof v === "object" && v !== null && Array.isArray((v as JudgeRecord).points);
}

/** What the result offers for the conversation (PD-30, P-5, P-14): "Find what went wrong" after a miss, "Teach me" after Give up, and after a pass with hints the order is reversed. */
function conversationOffer(db: StudyDb, attempt: AttemptRow, entryId: number): ConversationOffer {
  const label = attempt.gaveUp ? "Teach me" : attempt.countedAs === "miss" || attempt.countedAs === "assisted" ? "Find what went wrong" : null;
  return { label, first: attempt.countedAs !== "assisted", started: startedOf(db, attempt.id, entryId) };
}

/** The result of one attempt, in the words the result screen uses (PD-28); null when the attempt or its item is gone. */
export function resultView(db: StudyDb, attemptId: number): ResultView | null {
  const attempt = attemptById(db, attemptId);
  const item = attempt === null ? null : itemById(db, attempt.itemId);
  const entry = item === null ? null : entryById(db, item.entryId);
  if (attempt === null || item === null || entry === null) return null;
  const judge = isJudgeRecord(attempt.judge) ? attempt.judge : null;
  // A contest that won changes how the attempt counts, its points and where the entry stood after it; the attempt itself is as it was (PD-28).
  const regrade = latestChange(attempt.regrades);
  const c = item.content;
  const gaveUp = attempt.gaveUp;
  const outcome = gaveUp ? "gave_up" : attempt.countedAs === "nothing" ? "nothing" : attempt.countedAs === "miss" ? "miss" : "pass";
  const reported = (attempt.outcomeReported ?? null) as ResultView["reported"];
  const slower = (regrade === null ? judge?.slower === true : regrade.slower) && attempt.countedAs === "miss";
  const tests = isTestsRecord(attempt.tests) ? attempt.tests : null;

  const ticks = ticksOf(attempt.work);
  const keyMatched = typeof (attempt.work as { keyMatched?: unknown } | null)?.keyMatched === "boolean" ? ((attempt.work as { keyMatched: boolean }).keyMatched) : null;
  // Who settled the final answer: the judge, by meaning, or code, when it was sure (fair judging); absent in an attempt kept before then.
  const finalBy = (attempt.work as { finalBy?: unknown } | null)?.finalBy === "judge" ? "judge" : null;
  // Work beside a final answer that the item does not mark is read only for where a wrong answer went wrong: its ticks count for
  // nothing, so no score is shown for it.
  const unmarked = asksFinalAnswer(c) && !c.checks.includes("judge");
  const headline = gaveUp
    ? "You gave up on this one"
    : ticks !== null
      ? "Checked by your own ticks"
      : attempt.countedAs === "nothing"
        ? "Counted for nothing"
        : attempt.countedAs === "miss"
          ? "Not yet"
          : attempt.countedAs === "study"
            ? "Passed, after reading the note"
            : attempt.countedAs === "assisted"
              ? "Passed, with hints"
              : "Passed";
  let detail: string | null = null;
  if (gaveUp) detail = "It counts as not yet. The reference solution is below.";
  else if (regrade !== null) detail = "You contested the verdict and it was changed: this counts as shown here, and the skill's rung was worked out again from it.";
  else if (ticks !== null) detail = "Your own ticks count for nothing: they only pick the next item. Type your answer or upload a photo or file of your work next time for a verdict that counts.";
  else if (slower) detail = tests !== null ? "Every test passed, but a faster approach exists, so this is not a pass yet." : "The site accepted it, but a faster approach exists, so this is not a pass yet.";
  else if (tests !== null && !tests.allPassed && attempt.countedAs === "miss") detail = `${tests.results.filter((r) => r.passed).length} of ${tests.results.length} tests passed. A test that fails is a "not yet" at once: no model was asked.`;
  else if (reported === "after_solution") detail = "You looked at the solution, so it counts as not yet.";
  else if (finalBy === "judge" && keyMatched === false) detail = null;
  else if (keyMatched === false && judge === null) detail = "Your answer does not match the answer key, so it counts as not yet.";
  else if (keyMatched === false && judge?.wentWrong !== undefined) detail = "Your final answer does not match the answer key, so it counts as not yet. The judge read your work to find where it went wrong.";
  else if (keyMatched === false) detail = "Your answer does not match the answer key, so it counts as not yet, and the judge was not asked.";
  else if (attempt.countedAs === "nothing") detail = attempt.verdict === "Counted for nothing" ? "The judge could not read your work, and you chose to count nothing. The next item follows." : "A site with no check, and no work to read: nothing counts, and the next item follows.";
  else if (attempt.countedAs === "study") detail = "A pass after reading the note counts as study, not as a pass. The skill stays on its rung.";
  else if (attempt.countedAs === "assisted" && attempt.phase === "mastered") detail = "A pass after hints. It keeps the skill, but it is not a clean pass.";
  else if (attempt.countedAs === "pass" && judge === null && reported === "site_pass") detail = "The site's verdict counts alone: the approach was not checked.";

  const needsChoice = attempt.countedAs === "assisted" && attempt.phase === "climbing" && attempt.choice === null && entry.phase === "climbing" && entry.rung === attempt.rung;
  const rungAfter = regrade?.rungAfter ?? attempt.rungAfter ?? attempt.rung;
  const phaseAfter = regrade?.phaseAfter ?? attempt.phaseAfter;
  // A test can be faulty too. The learner's own report and Give up still stand.
  const canContest = !gaveUp && attempt.countedAs === "miss" && reported !== "after_solution" && reported !== "not_solved" && (judge !== null || keyMatched === false || tests?.allPassed === false);
  const referenceState: ReferenceState = c.reference !== null ? "have" : c.statement !== null ? "can_write" : "needs_statement";
  const costs = c.costs !== null || judge?.yours != null ? { reference: c.costs, yours: judge?.yours ?? null, slower: judge?.slower === true } : null;
  const handed = handedIn(db, item.id, attempt.work);
  const hintsAsked = Array.isArray(attempt.hints) ? attempt.hints.length : 0;
  return {
    attemptId,
    itemId: item.id,
    entryId: entry.id,
    subject: entry.subject ?? "",
    title: entry.title,
    outcome,
    countedAs: attempt.countedAs,
    headline,
    detail,
    reported,
    score: gaveUp || unmarked ? null : attempt.score,
    points: gaveUp || unmarked ? [] : (regrade?.points ?? judge?.points ?? []),
    reasons: gaveUp ? null : regrade !== null ? regrade.reason : judge === null || judge.reasons === "" ? null : judge.reasons,
    costs,
    hideReference: slower,
    basis: BASIS_LABEL[item.basis],
    ...(c.source == null ? {} : { source: sourceLine(c.source), sourceAs: c.source.as }),
    ...(c.figure == null ? {} : { hasFigure: true }),
    referenceBy: item.referenceBy,
    referenceByline: referenceByline(item),
    reference: c.reference,
    keyPoints: c.keyPoints,
    referenceState,
    // Only a judgement read the code; Give up has none.
    codeRead: c.workspace === "code_box" && tests === null && judge !== null && !gaveUp,
    tests: tests === null ? null : testsView(tests),
    answerKey: c.answerKey,
    // After a contest changed the verdict, the first decision on the final answer and where it went wrong no longer stand.
    keyMatched: regrade === null ? keyMatched : null,
    finalWhy: regrade === null && finalBy === "judge" && judge?.final !== undefined && judge.final.why !== "" ? judge.final.why : null,
    statement: c.statement,
    name: c.name,
    url: c.url,
    hints: hintsAsked,
    studied: attempt.studied,
    minutes: attempt.minutes,
    needsChoice,
    choice: attempt.choice,
    mastered: attempt.phase === "climbing" && phaseAfter === "mastered",
    phase: entry.phase,
    rungBefore: attempt.rung,
    rungAfter,
    rungCount: topRung(rungsOf(db, entry.id)),
    movedFsrs: attempt.movedFsrs,
    ticks,
    weak: weakViews(db, attempt.id, attempt.weak),
    added: handed.added,
    answerPicture: handed.answer,
    typedDrawing: typedDrawingOf(c, attempt.work),
    handwritten: handed.handwritten,
    read: judge?.read ?? null,
    typed: typedOf(c, attempt.work),
    words: wordsOf(attempt.work),
    // Give up with no final answer typed has none to show.
    finalAnswer: asksFinalAnswer(c) && !(gaveUp && (finalAnswerOf(attempt.work) ?? "").trim() === "") ? (finalAnswerOf(attempt.work) ?? "") : null,
    // With no work shown, what is wrong with a final answer the judge decided is its reason, already beside the answer.
    wentWrong: regrade !== null || (finalBy === "judge" && !hasShownWork({ code: (attempt.work as { code?: string } | null)?.code ?? "", images: (attempt.work as { images?: unknown[] } | null)?.images ?? [] }, handed.answerFile)) ? null : (judge?.wentWrong ?? null),
    conversation: conversationOffer(db, attempt, entry.id),
    canContest,
    contests: attempt.regrades.map((g) => ({ argument: g.argument, outcome: g.outcome, reason: g.reason })),
    originalVerdict: regrade === null ? null : attempt.original.verdict,
  };
}
