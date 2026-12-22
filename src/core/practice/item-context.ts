// What the hint and the judge are given about an item (PD-5, PD-24, PD-25): the problem, the skill and rung it sits on, the reference and key
// points when they exist, and what the user did (their code and words, the hints so far, the screenshots). Both calls follow the user's
// press and run past the usage stop (PD-33), so this file only gathers; it never decides whether a call may start.
import type { Workspace } from "../../shared/practice.ts";
import { describeDrawing } from "../../shared/ink.ts";
import { tableForModel } from "../../shared/answer-table.ts";
import { holdsTable, mapTables } from "../../shared/markdown-dollars.ts";
import type { CallAttachment, ImageFile } from "../calls/call-types.ts";
import type { StudyDb } from "../db.ts";
import { keptSvg } from "../figures/kept.ts";
import { cleanSvg, figurePicture } from "../figures/svg.ts";
import { figureMarks, itemFigures } from "../../shared/figures.ts";
import { lessonLearner } from "../teach/learner-context.ts";
import { itemById, type ItemRow } from "./items.ts";
import { imageForModel, readImage } from "./images.ts";
import { entryById, rungsOf, type EntryRow } from "./store.ts";
import { answerPictureOf, isPicture, pagesOf, photosOf, workOf, type ImageRef, type WorkRow } from "./work.ts";
import { ANSWER_PICTURE_NAME } from "../../shared/answer-record.ts";
import { workFileText, workFileWhat } from "./work-files.ts";
import { topRung } from "./ladder.ts";

export interface ItemContext {
  item: ItemRow;
  entry: EntryRow;
  subjectName: string;
  rungCount: number;
  aboutMe: string;
  work: WorkRow | null;
}

/** The item, its entry and the user's work on it; null when the item or its entry is gone. */
export function itemContext(db: StudyDb, itemId: number): ItemContext | null {
  const item = itemById(db, itemId);
  const entry = item === null ? null : entryById(db, item.entryId);
  if (item === null || entry === null) return null;
  const subject = entry.subject ?? "";
  return {
    item,
    entry,
    subjectName: (db.prepare("SELECT name FROM subjects WHERE code = ?").get(subject) as { name: string } | undefined)?.name ?? subject,
    rungCount: topRung(rungsOf(db, entry.id)),
    aboutMe: lessonLearner(db).aboutMe,
    work: workOf(db, itemId),
  };
}

/**
 * The learner's typed work as a prompt quotes it: blank lines before it and space after it go, so the first line keeps its indent (a
 * line of code inside a block, or a step set in under the one before), and a table made with Table's window is written out cell by
 * cell (tableForModel), since a model reads the `|` of a formula inside a cell as the cell's end. Nothing else changes. Emptiness is
 * still tested with `trim()`.
 */
export const asTyped = (text: string): string => {
  const kept = text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
  return holdsTable(kept) ? mapTables(kept, tableForModel) : kept;
};

/**
 * The problem's own words, as the user sees them: the statement, else the outside problem's name and address; then what to hand in, which
 * the learner reads in a box of its own under the problem (the user, 2026-12-21). Its requirements are the problem's, so every call that
 * reads the problem (the judge, the hints, the conversation) reads them too; only the app's way of typing an answer is never one.
 */
export function problemText(item: ItemRow): string {
  const c = item.content;
  const head = c.name === null ? "" : `${c.name}${c.url === null ? "" : ` (${c.url})`}\n\n`;
  const body = c.statement === null ? `${head}(The statement has not been pasted.)` : `${head}${c.statement}`;
  return c.handIn == null
    ? body
    : `${body}\n\nHOW TO ANSWER (shown in a box of its own under the problem; what it asks of the answer is part of the problem, but the app's way of typing an answer is never a requirement of form)\n${c.handIn}`;
}

/**
 * The problem's pictures, for a call that reads the problem: the picture of the page that holds the figure of a problem served as itself
 * (PD-14), then each figure the app drew for the problem, as the learner sees it, named by its mark in the statement (stage E of
 * "Answers that fit the problem", docs/later.md: until then a model read only a drawn figure's one-line description). A figure not drawn
 * yet, or whose drawing cannot be read, is left out; its description in the statement stays.
 */
export async function figureAttachments(db: StudyDb, studyDir: string, item: ItemRow): Promise<CallAttachment[]> {
  const out: CallAttachment[] = [];
  const file = item.content.figure;
  const bytes = file == null ? null : readImage(studyDir, file);
  const image = bytes === null ? null : await imageForModel(bytes);
  if (image !== null) out.push({ kind: "images", images: [image], label: "the page that shows the problem's figure" });
  for (const mark of figureMarks(item.content.statement ?? "")) {
    const svg = keptSvg(db, itemFigures(item.id), mark.id);
    const clean = svg === null ? null : cleanSvg(svg);
    if (clean === null || !clean.ok) continue;
    const picture = await figurePicture(clean.svg, clean.widthPt, clean.heightPt);
    out.push({ kind: "images", images: [picture], label: `the problem's figure marked figure:${mark.id} in the statement, as the learner sees it${mark.shows.trim() === "" ? "" : ` (it shows ${mark.shows.trim()})`}` });
  }
  return out;
}

/** The pictures of some saved files, scaled down for the model (PD-34); the ones that cannot be read are left out, and named in `missing`. */
async function scaledImages(studyDir: string, refs: readonly ImageRef[], missing: string[]): Promise<ImageFile[]> {
  const images: ImageFile[] = [];
  for (const ref of refs) {
    const bytes = readImage(studyDir, ref.file);
    const scaled = bytes === null ? null : await imageForModel(bytes);
    if (scaled !== null) images.push(scaled);
    else missing.push(ref.name);
  }
  return images;
}

/**
 * An item answered in writing: typed in the app (text_box) or done on paper (paper). Both take typed words, pages handwritten on the
 * app's pad and photos (the user, 2026-12-06), so their pictures are photos of work, not screenshots of a site, and other files of the
 * work (the user, 2026-12-08; work-files.ts).
 */
export const isWritten = (workspace: Workspace): boolean => workspace === "text_box" || workspace === "paper";

/** What a picture of the learner's work is called in a prompt: a photo of written work, a screenshot of work done on a site. */
export const pictureNoun = (workspace: Workspace): string => (isWritten(workspace) ? "a photo" : "a screenshot");

/** Where an answer typed in the app (text_box) was done, for a prompt: typed alone, or with handwritten pages, photos or files beside it. */
export const typedWhere = (work: WorkRow | null): string =>
  (work?.images.length ?? 0) > 0 ? "in the app: typed, and handwritten on the app's pad or shown in photos or files the learner added" : "in the app, typed as text";

/** The pictures and files the learner added, in words for a prompt: "2 photos", "a photo and the file "costs.xlsx"". */
export function addedInWords(refs: readonly ImageRef[], noun: string): string {
  const pictures = refs.filter(isPicture).length;
  const files = refs.filter((r) => !isPicture(r)).map((r) => `"${r.name}"`);
  const parts: string[] = [];
  if (pictures > 0) parts.push(pictures === 1 ? noun : `${pictures} ${noun.replace(/^an? /, "")}s`);
  if (files.length > 0) parts.push(`${files.length === 1 ? "the file" : "the files"} ${files.join(", ")}`);
  return parts.join(" and ");
}

/**
 * A file the learner added as a call takes it: a PDF as itself, any other file as its text under a heading with its name; none when it is
 * gone or cannot be read.
 */
function fileAttachment(studyDir: string, ref: ImageRef): CallAttachment[] {
  const bytes = readImage(studyDir, ref.file);
  if (bytes === null) return [];
  if (ref.mediaType === "application/pdf") return [{ kind: "pdf", data: bytes, label: `the file "${ref.name}" the learner added` }];
  let text: string | null;
  try {
    text = workFileText(ref.mediaType, bytes);
  } catch {
    return [];
  }
  if (text === null) return [];
  return [{ kind: "text", text: `THE FILE "${ref.name}" THE LEARNER ADDED (${workFileWhat(ref.mediaType)})\n${text}`, label: `the file "${ref.name}" the learner added, as text` }];
}

/**
 * The picture of a final answer that is a drawing (stage E of "Answers that fit the problem"): the pad's page drawn into a picture, or the
 * picture the learner added and chose as the answer; undefined for any other answer.
 */
export function answerPictureIn(work: { images: readonly ImageRef[]; finalRecord: WorkRow["finalRecord"] }): ImageRef | undefined {
  const record = work.finalRecord;
  if (record?.kind !== "drawing") return undefined;
  // The same order the Final answer tab shows them in: a drawing typed in its notation, then a picture chosen on Upload, then the pad's page.
  return record.typed?.used !== true && record.upload !== null ? work.images.find((i) => i.id === record.upload) : answerPictureOf(work.images);
}

/**
 * The work as the attachments a call takes, each named for the model (attachment-names.ts): first a final answer that is a drawing, as the
 * picture named the learner's final answer, with the shapes drawn on it in words; then the user's screenshots or photos, scaled down for
 * the model (PD-34); then the other files they added (a PDF, or a file's text); then the pictures of the handwritten pages in page order as
 * an attachment of their own, and after them, when the pages hold shapes drawn with the pad's tools or are drawn over the problem's
 * figures, those in words (describeDrawing): the typed words exactly, what each line or arrow joins, and which marks are the learner's. None
 * when there are none. A file that cannot be read is left out, and its name is added to `missing` when it is given.
 */
export async function workAttachments(studyDir: string, work: WorkRow | null, noun = "a screenshot", missing: string[] = []): Promise<CallAttachment[]> {
  if (work === null || work.images.length === 0) return [];
  const answer = answerPictureIn(work);
  const answerImages = answer === undefined ? [] : await scaledImages(studyDir, [answer], missing);
  // The figure under the answer's page is said with the answer (describeAnswer), so only the parts drawn with the tools are told here.
  // A drawing typed in its notation is said with the answer as typed (describeAnswer); what is left on the pad is not the answer.
  const answerShapes =
    answer === undefined || work.finalRecord?.kind !== "drawing" || work.finalRecord.upload !== null || work.finalRecord.typed?.used === true
      ? null
      : describeDrawing({ version: 2, pages: work.finalRecord.ink.pages }, () => "The final answer");
  const added = photosOf(work.images).filter((i) => i !== answer);
  const photos = await scaledImages(studyDir, added.filter(isPicture), missing);
  const files = added
    .filter((r) => !isPicture(r))
    .flatMap((r) => {
      const read = fileAttachment(studyDir, r);
      if (read.length === 0) missing.push(r.name);
      return read;
    });
  const pages = await scaledImages(studyDir, pagesOf(work.images), missing);
  const drawn = pages.length === 0 || work.ink === null ? null : describeDrawing(work.ink);
  return [
    ...(answerImages.length === 0 ? [] : [{ kind: "images" as const, images: answerImages, label: ANSWER_PICTURE_NAME }]),
    ...(answerShapes === null ? [] : [{ kind: "text" as const, text: `THE PARTS OF THE FINAL ANSWER DRAWN WITH THE PAD'S TOOLS (the words exactly as the learner typed them, and what each line or arrow joins)\n${answerShapes}`, label: "the parts of the final answer drawn with the pad's tools, in words" }]),
    ...(photos.length === 0 ? [] : [{ kind: "images" as const, images: photos, label: `${photos.length === 1 ? noun : `${photos.length} ${noun.replace(/^a /, "")}s`} the learner added` }]),
    ...files,
    ...(pages.length === 0 ? [] : [{ kind: "images" as const, images: pages, label: `${pages.length === 1 ? "a handwritten page" : `${pages.length} handwritten pages`} the learner wrote in the app` }]),
    ...(drawn === null
      ? []
      : [
          {
            kind: "text" as const,
            text: `THE PARTS OF THE HANDWRITTEN PAGES DRAWN WITH THE PAD'S TOOLS (the words exactly as the learner typed them, and what each line or arrow joins; the pictures show where each part is)\n${drawn}`,
            label: "the parts of the handwritten pages drawn with the pad's tools, in words",
          },
        ]),
  ];
}
