// What the user has done on an item that is not finished (PD-24, PD-25), kept in `practice_work` as it happens: the time with the item
// open, whether Study was opened, each hint, the code and words pasted, the screenshots, and the report. Leaving the item keeps all of
// it, and a report is saved before any call, so the judge can run later after an outage (PD-33). When the item is finished the attempt
// copies it.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { AnswerRecord } from "../../shared/answer-record.ts";
import { parseInk, type InkDoc } from "../../shared/ink.ts";
import type { HintRecord, ImageView, JudgeRecord, ReportOutcome } from "../../shared/practice-item.ts";
import { markStarted } from "./items.ts";

/** The kinds of picture the app keeps: photos, screenshots and the pictures of handwritten pages (PD-34). */
export type PictureType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

/** The other files a written item's work may hold (work-files.ts): a PDF, an Excel workbook, a PowerPoint deck, or a text file. */
export type DocumentType =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  | "text/html"
  | "text/markdown"
  | "text/csv"
  | "text/plain";

/**
 * A file kept with an item's work, under the study folder's `sources/practice/`, as it was given: a picture (a screenshot, a photo, a
 * handwritten page) or, in a written item, another file the user added (the user, 2026-12-08). The list is still called `images` in the
 * record, as it was when it held only pictures.
 */
export interface ImageRef {
  id: number;
  name: string;
  /** The file's path under the study folder, with forward slashes. */
  file: string;
  mediaType: PictureType | DocumentType;
  at: string;
  /** Set (counted from 1) for a picture made from a handwritten page; absent for a photo, a screenshot or a file the user added. */
  page?: number;
  /** Set for the picture of a final answer drawn on the pad (stage E of "Answers that fit the problem"), which is neither a page of the work nor a file the user added. */
  answer?: true;
}

/** True for a picture; false for a PDF, a workbook, a deck or a text file. */
export const isPicture = (ref: Pick<ImageRef, "mediaType">): boolean => ref.mediaType.startsWith("image/");

/** What kind of file a saved one that is not a picture is, for the window's list; undefined for a picture. */
export function fileKindOf(ref: Pick<ImageRef, "mediaType">): ImageView["kind"] {
  if (isPicture(ref)) return undefined;
  if (ref.mediaType === "application/pdf") return "pdf";
  if (ref.mediaType.includes("spreadsheetml")) return "sheet";
  if (ref.mediaType.includes("presentationml")) return "slides";
  return "text";
}

/** The pictures and files of an item's work as the window sees them. */
export const imageViews = (images: readonly ImageRef[]): ImageView[] =>
  images.map((i) => {
    const kind = fileKindOf(i);
    return { id: i.id, name: i.name, ...(i.page === undefined ? {} : { page: i.page }), ...(i.answer === true ? { answer: true as const } : {}), ...(kind === undefined ? {} : { kind }) };
  });

/** The pictures of the handwritten pages, in page order. */
export const pagesOf = (images: readonly ImageRef[]): ImageRef[] => images.filter((i) => i.page !== undefined).sort((a, b) => (a.page as number) - (b.page as number));

/** The photos, screenshots and files the user added: everything kept that is not a handwritten page or a drawn final answer. */
export const photosOf = (images: readonly ImageRef[]): ImageRef[] => images.filter((i) => i.page === undefined && i.answer !== true);

/** The picture of the final answer drawn on the pad, when there is one. */
export const answerPictureOf = (images: readonly ImageRef[]): ImageRef | undefined => images.find((i) => i.answer === true);

/** The judge's answer once it came back: kept until the user changes the work or the report, so a later press never asks again. */
export interface SavedJudge {
  record: JudgeRecord | null;
  score: number | null;
}

export interface WorkRow {
  itemId: number;
  seconds: number;
  studied: boolean;
  hints: HintRecord[];
  code: string;
  /** The final answer of an item with an answer key, typed beside the work. */
  finalAnswer: string;
  /** The final answer's parts, given in one of the app's own boxes; null for the plain box. `finalAnswer` is made from them. */
  finalRecord: AnswerRecord | null;
  words: string;
  images: ImageRef[];
  /** What the user wrote by hand; null when there is none. */
  ink: InkDoc | null;
  outcome: ReportOutcome | null;
  minutes: number | null;
  skipCheck: boolean;
  reportedAt: string | null;
  judgeFailure: string | null;
  judge: SavedJudge | null;
  /** Done was pressed on a sketch kept on paper: the reference is shown and the user ticks the key points their sketch had (PD-27). */
  revealedAt: string | null;
  /** The key points ticked in that reveal, as numbers counted from 0; null before the reveal. */
  ticks: number[] | null;
  updatedAt: string;
}

/** Work shown beside a final answer: typed text, or a photo, file or handwritten page. */
/**
 * Whether work was shown beside the final answer: typed work, or a picture or file that is not the final answer itself (a drawn answer's
 * picture, or the file at `answerFile`, a picture the learner chose as the answer). Images are refs in the item's work, file paths in an
 * attempt.
 */
export const hasShownWork = (w: { code: string; images: readonly unknown[] }, answerFile?: string): boolean =>
  w.code.trim() !== "" ||
  w.images.some((i) => {
    if (typeof i === "string") return i !== answerFile;
    const ref = i as Partial<ImageRef> | null;
    return ref?.answer !== true && (answerFile === undefined || ref?.file !== answerFile);
  });

interface RawWork {
  item_id: number;
  seconds: number;
  studied: number;
  hints: string;
  code: string;
  final_answer: string;
  final_record: string | null;
  words: string;
  images: string;
  ink: string | null;
  outcome: ReportOutcome | null;
  minutes: number | null;
  skip_check: number;
  reported_at: string | null;
  judge_failure: string | null;
  judge: string | null;
  revealed_at: string | null;
  ticks: string | null;
  updated_at: string;
}

const fromRaw = (r: RawWork): WorkRow => ({
  itemId: r.item_id,
  seconds: r.seconds,
  studied: r.studied === 1,
  hints: JSON.parse(r.hints) as HintRecord[],
  code: r.code,
  finalAnswer: r.final_answer,
  finalRecord: r.final_record === null ? null : (JSON.parse(r.final_record) as AnswerRecord),
  words: r.words,
  images: JSON.parse(r.images) as ImageRef[],
  ink: parseInk(r.ink),
  outcome: r.outcome,
  minutes: r.minutes,
  skipCheck: r.skip_check === 1,
  reportedAt: r.reported_at,
  judgeFailure: r.judge_failure,
  judge: r.judge === null ? null : (JSON.parse(r.judge) as SavedJudge),
  revealedAt: r.revealed_at,
  ticks: r.ticks === null ? null : (JSON.parse(r.ticks) as number[]),
  updatedAt: r.updated_at,
});

/** The work kept for an item; null when the user has done nothing on it yet. */
export function workOf(db: StudyDb, itemId: number): WorkRow | null {
  const r = db.prepare("SELECT * FROM practice_work WHERE item_id = ?").get(itemId) as RawWork | undefined;
  return r === undefined ? null : fromRaw(r);
}

/** What `patchWork` may change. A field that is present replaces the saved one. */
export interface WorkPatch {
  seconds?: number;
  studied?: boolean;
  hints?: HintRecord[];
  code?: string;
  finalAnswer?: string;
  finalRecord?: AnswerRecord | null;
  words?: string;
  images?: ImageRef[];
  ink?: InkDoc | null;
  outcome?: ReportOutcome | null;
  minutes?: number | null;
  skipCheck?: boolean;
  reportedAt?: string | null;
  judgeFailure?: string | null;
  judge?: SavedJudge | null;
  revealedAt?: string | null;
  ticks?: number[] | null;
}

/** Columns of `practice_work` by patch field, with how each value is written. */
const COLUMNS: { [K in keyof WorkPatch]-?: { column: string; write: (v: NonNullable<WorkPatch[K]> | null) => string | number | null } } = {
  seconds: { column: "seconds", write: (v) => v as number },
  studied: { column: "studied", write: (v) => (v === true ? 1 : 0) },
  hints: { column: "hints", write: (v) => JSON.stringify(v ?? []) },
  code: { column: "code", write: (v) => (v ?? "") as string },
  finalAnswer: { column: "final_answer", write: (v) => (v ?? "") as string },
  finalRecord: { column: "final_record", write: (v) => (v === null ? null : JSON.stringify(v)) },
  words: { column: "words", write: (v) => (v ?? "") as string },
  images: { column: "images", write: (v) => JSON.stringify(v ?? []) },
  ink: { column: "ink", write: (v) => (v === null ? null : JSON.stringify(v)) },
  outcome: { column: "outcome", write: (v) => (v ?? null) as string | null },
  minutes: { column: "minutes", write: (v) => (v ?? null) as number | null },
  skipCheck: { column: "skip_check", write: (v) => (v === true ? 1 : 0) },
  reportedAt: { column: "reported_at", write: (v) => (v ?? null) as string | null },
  judgeFailure: { column: "judge_failure", write: (v) => (v ?? null) as string | null },
  judge: { column: "judge", write: (v) => (v === null ? null : JSON.stringify(v)) },
  revealedAt: { column: "revealed_at", write: (v) => (v ?? null) as string | null },
  ticks: { column: "ticks", write: (v) => (v === null ? null : JSON.stringify(v)) },
};

/** What the judge reads: a change to any of these makes a kept answer out of date. */
const JUDGED_FIELDS = ["code", "finalAnswer", "finalRecord", "words", "images", "ink", "outcome", "skipCheck"] as const;

/**
 * Saves a change to an item's work, and makes the item started (it stays the entry's next item until it is finished or set aside, PD-24)
 * unless the change is only the timer's first moments: `startsItem` is false for those.
 */
export function patchWork(db: StudyDb, itemId: number, patch: WorkPatch, clock: Clock = systemClock, startsItem = true): void {
  const at = timestamp(clock());
  db.prepare("INSERT OR IGNORE INTO practice_work (item_id, updated_at) VALUES (?, ?)").run(itemId, at);
  const sets: string[] = ["updated_at = ?"];
  const values: (string | number | null)[] = [at];
  // The judge's kept answer goes when what it read changes (a screen that sends the same text again changes nothing).
  const before = workOf(db, itemId);
  if (patch.judge === undefined && before?.judge != null && JUDGED_FIELDS.some((k) => patch[k] !== undefined && JSON.stringify(patch[k]) !== JSON.stringify(before[k]))) patch = { ...patch, judge: null };
  for (const key of Object.keys(patch) as (keyof WorkPatch)[]) {
    if (patch[key] === undefined) continue;
    const col = COLUMNS[key];
    sets.push(`${col.column} = ?`);
    values.push((col.write as (v: unknown) => string | number | null)(patch[key]));
  }
  db.prepare(`UPDATE practice_work SET ${sets.join(", ")} WHERE item_id = ?`).run(...values, itemId);
  if (startsItem) markStarted(db, itemId);
}
