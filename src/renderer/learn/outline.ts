// The lesson page's outline and margins, as plain functions a test can run. The outline
// lists the landmarks of the part of the lesson shown so far. When the lesson has headings,
// each heading is a main entry and the examples, predictions, questions and excerpts that
// follow it are listed under it; a lesson with no headings (every lesson written before
// headings existed) shows the flat list. A recap and the finish are main entries too.
import { citationKey, isSettled, questionsOf, type Answers, type Citation, type Lesson, type LessonBlock } from "../../shared/lesson.ts";

export type LandmarkKind = "heading" | "example" | "reveal" | "question" | "excerpt" | "recap" | "finish";

export interface Landmark {
  kind: LandmarkKind;
  /** The words in the outline. */
  label: string;
  /** The id of the element to scroll to. */
  anchor: string;
  /** 0 for a main entry, 1 for an entry listed under the heading above it. */
  level: 0 | 1;
}

/** The id of the element that holds the block at this position. */
export function blockAnchor(index: number): string {
  return `lesson-block-${index}`;
}

export const FINISH_ANCHOR = "lesson-finish";

/** The landmark a block makes (without its level), or null when it makes none (plain text, the other roles and a sub-heading). `questionNumber` counts the questions up to this one. */
function landmarkOf(block: LessonBlock, index: number, questionNumber: number, citations: Record<string, Citation>): Omit<Landmark, "level"> | null {
  const anchor = blockAnchor(index);
  switch (block.kind) {
    case "heading":
      // A sub-heading sits inside a part and is not a landmark.
      return block.level === 2 ? null : { kind: "heading", label: block.text, anchor };
    case "example":
      return { kind: "example", label: block.title, anchor };
    case "reveal":
      return { kind: "reveal", label: "Predict first", anchor };
    case "question":
      return { kind: "question", label: `Question ${questionNumber}`, anchor };
    case "excerpt": {
      // A source excerpt whose citation is missing draws nothing, so it has no landmark either.
      const citation = citations[citationKey(block.ref)];
      return citation === undefined ? null : { kind: "excerpt", label: "From the source", anchor };
    }
    case "text":
      return block.role === "recap" ? { kind: "recap", label: "Recap", anchor } : null;
  }
}

/**
 * The landmarks of the first `shown` blocks, in lesson order, with the lesson's end last once it
 * is reached, named after what the end offers ("Finish" unless told otherwise). A heading, the
 * recap and the end are main entries (level 0); anything else after a heading is listed under it
 * (level 1) until the recap. With no headings every entry is level 0.
 */
export function lessonLandmarks(blocks: readonly LessonBlock[], shown: number, citations: Record<string, Citation>, finishShown: boolean, finishLabel = "Finish"): Landmark[] {
  const marks: Landmark[] = [];
  let questions = 0;
  let underHeading = false;
  for (let i = 0; i < shown; i++) {
    const block = blocks[i];
    if (block === undefined) break;
    if (block.kind === "question") questions += 1;
    const mark = landmarkOf(block, i, questions, citations);
    if (mark === null) continue;
    const main = mark.kind === "heading" || mark.kind === "recap";
    if (mark.kind === "heading") underHeading = true;
    else if (mark.kind === "recap") underHeading = false;
    marks.push({ ...mark, level: main || !underHeading ? 0 : 1 });
  }
  if (finishShown) marks.push({ kind: "finish", label: finishLabel, anchor: FINISH_ANCHOR, level: 0 });
  return marks;
}

export interface QuestionProgress {
  answered: number;
  total: number;
}

/** How many of the lesson's questions are done (right, out of tries, or "I don't know"), out of all of them. */
export function questionProgress(lesson: Pick<Lesson, "blocks">, answers: Answers): QuestionProgress {
  const questions = questionsOf(lesson);
  return { answered: questions.filter((q) => isSettled(q, answers[q.id])).length, total: questions.length };
}

/** The progress sentence for the right margin. */
export function progressText({ answered, total }: QuestionProgress): string {
  if (total === 0) return "No questions in this lesson";
  return `${answered} of ${total} ${total === 1 ? "question" : "questions"} answered`;
}

/** The share of the meter to fill: questions answered, or the blocks reached when the lesson has no questions. */
export function meterFraction(progress: QuestionProgress, reached: number, blockCount: number): number {
  if (progress.total > 0) return progress.answered / progress.total;
  return blockCount === 0 ? 0 : reached / blockCount;
}

/** The room each margin needs beside the reading column (pixels, the left one's outline is the wider need); below it the margins fold into a row above the text. */
export const MARGIN_MIN_PX = 190;

/** True when the panel is too narrow to show both margins, each `marginMin` pixels wide, beside a column of the given width. */
export function foldMargins(panelWidth: number, columnWidth: number, marginMin = MARGIN_MIN_PX): boolean {
  return panelWidth < columnWidth + 2 * marginMin;
}

/**
 * How far below the top of the scrolling box a part's top must come for the outline to mark it as the part being read
 * (pixels). A press on the outline puts a part's top 24 px down (the parts' scroll margin), above this line, so the part
 * pressed is also the part marked. A page's head (a note's title, course line and Studied before, about 180 px) keeps the
 * first part below it, so a page that has not been scrolled marks its first part.
 */
export const READING_LINE_PX = 96;

/**
 * The part being read: the last part whose top has come up to the reading line; the first part while none has; the last
 * part once the box is scrolled to its bottom, as the last parts may be too short ever to reach the line. Each part's top is
 * measured from the top of the box, in order down the page. Null when there are no parts.
 */
export function readingAnchor(parts: readonly { anchor: string; top: number }[], atBottom: boolean, line = READING_LINE_PX): string | null {
  if (parts.length === 0) return null;
  if (atBottom) return parts.at(-1)?.anchor ?? null;
  return (parts.filter((p) => p.top <= line).at(-1) ?? parts[0])?.anchor ?? null;
}

/**
 * Where an unfinished lesson opens when no place is kept for it, as after the app was opened again: at the open question when the
 * user has tried it already, so its feedback shows; else at the first block after the last question finished, the first passage
 * not yet read (the end, when that question was the lesson's last block); else at its top, null. A place the user scrolled to in
 * this run of the app wins over it (LessonFrame).
 */
export function resumeAnchor(blocks: readonly LessonBlock[], answers: Answers): string | null {
  const open = blocks.findIndex((b) => b.kind === "question" && !isSettled(b.question, answers[b.question.id]));
  const openBlock = blocks[open];
  if (openBlock?.kind === "question" && answers[openBlock.question.id] !== undefined) return blockAnchor(open);
  const done = blocks.slice(0, open === -1 ? blocks.length : open).findLastIndex((b) => b.kind === "question" && isSettled(b.question, answers[b.question.id]));
  if (done === -1) return null;
  return done + 1 < blocks.length ? blockAnchor(done + 1) : FINISH_ANCHOR;
}
