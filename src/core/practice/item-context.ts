// What the hint and the judge are given about an item (PD-5, PD-24, PD-25): the problem, the skill and rung it sits on, the reference and key
// points when they exist, and what the user did (their code and words, the hints so far, the screenshots). Both calls follow the user's
// press and run past the usage stop (PD-33), so this file only gathers; it never decides whether a call may start.
import type { Workspace } from "../../shared/practice.ts";
import { describeDrawing } from "../../shared/ink.ts";
import { tableForModel } from "../../shared/answer-table.ts";
import { holdsTable, mapTables } from "../../shared/markdown-dollars.ts";
import type { CallAttachment, ImageFile } from "../calls/call-types.ts";
import type { StudyDb } from "../db.ts";
import { lessonLearner } from "../teach/learner-context.ts";
import { itemById, type ItemRow } from "./items.ts";
import { imageForModel, readImage } from "./images.ts";
import { entryById, rungsOf, type EntryRow } from "./store.ts";
import { isPicture, pagesOf, photosOf, workOf, type ImageRef, type WorkRow } from "./work.ts";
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

/** The problem's own words, as the user sees them: the statement, else the outside problem's name and address. */
export function problemText(item: ItemRow): string {
  const c = item.content;
  const head = c.name === null ? "" : `${c.name}${c.url === null ? "" : ` (${c.url})`}\n\n`;
  return c.statement === null ? `${head}(The statement has not been pasted.)` : `${head}${c.statement}`;
}

/** The picture of the page that holds the figure of a problem served as itself (PD-14), for a call that reads the problem: none when the item has no figure. */
export async function figureAttachments(studyDir: string, item: ItemRow): Promise<CallAttachment[]> {
  const file = item.content.figure;
  const bytes = file == null ? null : readImage(studyDir, file);
  const image = bytes === null ? null : await imageForModel(bytes);
  return image === null ? [] : [{ kind: "images", images: [image], label: "the page that shows the problem's figure" }];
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
 * The user's screenshots or photos as the attachment a call takes, scaled down for the model (PD-34), then the other files they added (a
 * PDF, or a file's text), then the pictures of the handwritten pages in page order as an attachment of their own, so the pages are always
 * the last pictures, and after them, when the pages hold shapes drawn with the pad's tools, those shapes in words (describeDrawing): the
 * typed words exactly, and what each line or arrow joins. None when there are none. A file that cannot be read is left out, and its name is
 * added to `missing` when it is given.
 */
export async function workAttachments(studyDir: string, work: WorkRow | null, noun = "a screenshot", missing: string[] = []): Promise<CallAttachment[]> {
  if (work === null || work.images.length === 0) return [];
  const added = photosOf(work.images);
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
