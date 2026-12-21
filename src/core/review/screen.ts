// The review screen's rows (RD-32 to RD-35, RD-42): one row for each concept answered in the sitting, with
// the answers still open from earlier sittings above them.
//
//   - This sitting's rows: every concept answered in it, misses first (open), passes after (folded in the window).
//   - Carried rows above: answers from earlier sittings that are still open difficulties (a miss, or a pass the
//     user ticked) or that no review screen has shown yet (a quiz closed at the next opening). When a concept has
//     an earlier open miss and this sitting asked it again, both sit in one row (Neon decisions row 20).
//   - A row's Unclear tick and note are the user's; the latest tick and note on a concept win on a later screen.
//     A row comes ticked when the concept was missed at its last two reviews, or when the user ticked it before
//     and did not finish (RD-34).
// Showing a screen records each answer it shows in `review_rows` (seen, with its tick), so "not yet seen" holds.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { Response } from "../../shared/lesson.ts";
import type { PreTick, ReviewedAnswer, ReviewGrade, ReviewRow, ReviewScreen } from "../../shared/review-session.ts";
import { closeRows, openDifficulties } from "./difficulties.ts";
import { studyDayOf } from "../study-day.ts";
import { reviewQuestionRow } from "./question-store.ts";
import { sittingById } from "./sittings.ts";
import { loadConceptInfos, reviewMembership, reviewTarget, targetInputs } from "./schedule.ts";

interface Rec {
  id: number;
  noteId: string;
  outcome: ReviewGrade;
  day: string;
  questionId: number | null;
  response: string | null;
}

interface RowState {
  answer_id: number;
  ticked: number;
  note: string;
  pre_tick: string | null;
  session_id: number;
  resolved_at: string | null;
}

const ANSWERED = "outcome IN ('pass', 'miss', 'idk') AND key_wrong = 0";

const toRec = (r: { id: number; note_id: string; outcome: string; study_day: string; question_id: number | null; response: string | null }): Rec => ({
  id: r.id,
  noteId: r.note_id,
  outcome: r.outcome as ReviewGrade,
  day: r.study_day,
  questionId: r.question_id,
  response: r.response,
});

const columns = "id, note_id, outcome, study_day, question_id, response";

/** Read without marking any answer seen. A pass that nobody has read needs attention too. */
export function earlierAnswers(db: StudyDb, sessionId: number, saved?: number[] | null): Rec[] {
  const ids = new Set(saved ?? openDifficulties(db).map((d) => d.answerId));
  if (saved == null) {
    const unseen = db.prepare(`SELECT id FROM review_answers a WHERE ${ANSWERED}
      AND NOT EXISTS (SELECT 1 FROM review_rows r WHERE r.answer_id = a.id)`).all() as { id: number }[];
    for (const r of unseen) ids.add(r.id);
  }
  const read = db.prepare(`SELECT ${columns} FROM review_answers WHERE id = ? AND ${ANSWERED}
    AND question_id IS NOT NULL AND (session_id IS NULL OR session_id <> ?)`);
  const earlier: Rec[] = [];
  for (const id of ids) {
    const r = read.get(id, sessionId) as Parameters<typeof toRec>[0] | undefined;
    if (r) earlier.push(toRec(r));
  }
  return earlier.sort((a, b) => a.id - b.id);
}

function collect(db: StudyDb, sessionId: number): { own: Rec[]; earlier: Rec[] } {
  const sitting = sittingById(db, sessionId);
  const own = (db.prepare(`SELECT ${columns} FROM review_answers WHERE session_id = ? AND ${ANSWERED} ORDER BY id`).all(sessionId) as Parameters<typeof toRec>[0][]).map(toRec);
  const membership = reviewMembership(db);
  const course = sitting?.courseCode;
  const earlier = earlierAnswers(db, sessionId, sitting?.earlierAnswers).filter((r) =>
    course == null ? membership.has(r.noteId) : membership.get(r.noteId)?.includes(course));
  return { own, earlier };
}

export function screenHasAnswer(db: StudyDb, sessionId: number, answerId: number): boolean {
  const { own, earlier } = collect(db, sessionId);
  return [...own, ...earlier].some((a) => a.id === answerId);
}

/** True when a screen for the sitting would show something: its own answers, or earlier ones still open or unseen. */
export function hasScreenContent(db: StudyDb, sessionId: number): boolean {
  const { own, earlier } = collect(db, sessionId);
  return own.length + earlier.length > 0;
}

const rowStateOf = (db: StudyDb, id: number): RowState | undefined =>
  db.prepare("SELECT answer_id, ticked, note, pre_tick, session_id, resolved_at FROM review_rows WHERE answer_id = ?").get(id) as RowState | undefined;

/**
 * Records the answers a screen shows, each once. A new miss inherits the tick and note of an open row of the same
 * concept (the latest tick and note win, M19.1); a miss comes ticked when the concept's review before it was a
 * miss too (RD-34).
 */
function recordSeen(db: StudyDb, sessionId: number, recs: readonly Rec[], clock: Clock): void {
  const at = timestamp(clock());
  for (const r of recs) {
    if (rowStateOf(db, r.id) !== undefined) continue;
    // A pass is a difficulty only when the user ticks it, and a later pass closes the earlier ones, so it takes no tick.
    const open =
      r.outcome === "pass"
        ? undefined
        : (db
            .prepare("SELECT ticked, note FROM review_rows WHERE note_id = ? AND resolved_at IS NULL AND (ticked = 1 OR note <> '') ORDER BY answer_id DESC LIMIT 1")
            .get(r.noteId) as { ticked: number; note: string } | undefined);
    const inherited = open;
    let ticked = inherited?.ticked ?? 0;
    let note = inherited?.note ?? "";
    let preTick: string | null = null;
    if (inherited === undefined && r.outcome !== "pass") {
      const before = db
        .prepare(`SELECT outcome FROM review_answers WHERE note_id = ? AND id < ? AND ${ANSWERED} ORDER BY id DESC LIMIT 1`)
        .get(r.noteId, r.id) as { outcome: string } | undefined;
      if (before !== undefined && before.outcome !== "pass") {
        ticked = 1;
        preTick = "missed_twice";
      }
    }
    db.prepare("INSERT INTO review_rows (answer_id, note_id, session_id, seen_at, ticked, note, pre_tick, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(r.id, r.noteId, sessionId, at, ticked, note, preTick, at);
  }
}

function reviewedOf(db: StudyDb, r: Rec): ReviewedAnswer | null {
  const q = r.questionId === null ? undefined : reviewQuestionRow(db, r.questionId);
  if (q === undefined || r.questionId === null) return null;
  const response: Response = r.response === null ? { kind: "idk" } : (JSON.parse(r.response) as Response);
  return { answerId: r.id, questionId: r.questionId, day: r.day, grade: r.outcome, written: q.written, response };
}

const isMiss = (g: ReviewGrade): boolean => g !== "pass";

/** The screen for a sitting: its rows, and the carried ones above. Showing it records what it shows as seen. */
export function buildScreen(db: StudyDb, sessionId: number, clock: Clock = systemClock): ReviewScreen {
  const { own, earlier } = collect(db, sessionId);
  db.prepare("UPDATE review_sessions SET earlier_answers = ? WHERE id = ? AND earlier_answers IS NULL").run(JSON.stringify(earlier.map((r) => r.id)), sessionId);
  recordSeen(db, sessionId, [...earlier, ...own], clock);
  // A concept shown on a screen today has had its help today, so its quiz question is cut today (RD-20).
  const day = studyDayOf(clock());
  for (const r of [...earlier, ...own]) db.prepare("UPDATE review_rows SET shown_day = ? WHERE answer_id = ? AND (shown_day IS NULL OR shown_day <> ?)").run(day, r.id, day);
  const infos = loadConceptInfos(db);
  const inputs = targetInputs(db, day);
  const chosen = inputs.subjects.get(sittingById(db, sessionId)?.courseCode ?? "");

  const notes = new Set([...own, ...earlier].map((r) => r.noteId));
  const rowFor = (noteId: string): ReviewRow | null => {
    const mine = own.filter((r) => r.noteId === noteId);
    const current = mine.at(-1);
    // Earlier answers newest first: the sitting's own older answers on the concept, then the carried ones.
    const before = [...mine.slice(0, -1), ...earlier.filter((r) => r.noteId === noteId)].sort((a, b) => b.id - a.id);
    const shown = [current, ...before].filter((r): r is Rec => r !== undefined);
    const states = shown.map((r) => rowStateOf(db, r.id)).filter((s): s is RowState => s !== undefined);
    const latest = states.reduce<RowState | undefined>((best, s) => (best === undefined || s.answer_id > best.answer_id ? s : best), undefined);
    const currentAnswer = current === undefined ? null : reviewedOf(db, current);
    const earlierAnswers = before.map((r) => reviewedOf(db, r)).filter((a): a is ReviewedAnswer => a !== null);
    if (currentAnswer === null && earlierAnswers.length === 0) return null;
    const info = infos.get(noteId);
    const target = info === undefined ? null : reviewTarget(inputs, info);
    const ticked = latest?.ticked === 1;
    const ticksFromBefore = states.some((s) => s.ticked === 1 && s.session_id !== sessionId);
    let preTick: PreTick | null = null;
    if (ticked) preTick = ticksFromBefore ? (latest?.pre_tick === "missed_twice" && currentAnswer === null ? "missed_twice" : "carried") : latest?.pre_tick === "missed_twice" ? "missed_twice" : null;
    return {
      noteId,
      title: info?.title ?? noteId,
      subject: chosen?.name ?? target?.course.name ?? inputs.subjects.get(info?.subject ?? noteId.replace(/-\d+$/, ""))?.name ?? "",
      current: currentAnswer,
      earlier: earlierAnswers,
      ticked,
      note: latest?.note ?? "",
      preTick,
    };
  };

  const rows = [...notes].map(rowFor).filter((r): r is ReviewRow => r !== null);
  // Misses first, then by the order they were asked.
  const key = (r: ReviewRow): [number, number] => {
    const first = r.current ?? (r.earlier[0] as ReviewedAnswer);
    return [isMiss(first.grade) ? 0 : 1, first.answerId];
  };
  rows.sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1]);
  return { sessionId, rows: rows.filter((r) => r.current !== null), carried: rows.filter((r) => r.current === null) };
}

/** The answer ids a screen shows for one concept: this sitting's and the earlier ones. */
function shownIds(db: StudyDb, sessionId: number, noteId: string): number[] {
  const { own, earlier } = collect(db, sessionId);
  return [...own, ...earlier].filter((r) => r.noteId === noteId).map((r) => r.id);
}

/** Saves a row's Unclear tick and note at once. A note ticks the row (the window sends both). */
export function setTick(db: StudyDb, sessionId: number, noteId: string, ticked: boolean, note: string, clock: Clock = systemClock): void {
  const at = timestamp(clock());
  for (const id of shownIds(db, sessionId, noteId)) {
    db.prepare("UPDATE review_rows SET ticked = ?, note = ?, updated_at = ? WHERE answer_id = ? AND resolved_at IS NULL").run(ticked ? 1 : 0, note, at, id);
  }
}

export interface TickedRow {
  noteId: string;
  title: string;
  note: string;
  /** Every answer the row shows (this sitting's and the earlier ones), newest last: what the conversation reads. */
  answerIds: number[];
}

/**
 * Continue (RD-35): closes the misses of every row that is not ticked, and returns the ticked rows, for the
 * conversation. Ticked rows stay open. Leaving the screen without pressing Continue closes nothing.
 */
export function closeUntickedRows(db: StudyDb, sessionId: number, clock: Clock = systemClock): TickedRow[] {
  const screen = buildScreen(db, sessionId, clock);
  const ticked: TickedRow[] = [];
  for (const row of [...screen.carried, ...screen.rows]) {
    if (row.ticked) {
      ticked.push({ noteId: row.noteId, title: row.title, note: row.note, answerIds: [...row.earlier, ...(row.current === null ? [] : [row.current])].map((a) => a.answerId).sort((a, b) => a - b) });
      continue;
    }
    const open = [row.current, ...row.earlier].filter((a): a is ReviewedAnswer => a !== null && a.grade !== "pass").map((a) => a.answerId);
    closeRows(db, open, "continue", sessionId, clock);
  }
  return ticked;
}
