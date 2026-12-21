// The user's own files for a subject, as a planner or a writer is told about them (M28.2,
// M27): which "yours" sources the subject has, what each is called, how long it is and where
// its headings are, so the model can go to the right place before it searches the web.
import { PAGE_BREAK } from "./pdf.ts";
import { FileValues } from "../file-values.ts";
import type { SourceRecord, SourceStore } from "./store.ts";
import { headingOutline } from "./tools.ts";

/** How many headings of one file are listed; a long book is found by searching, not by a long list. */
const HEADINGS_LISTED = 25;

// The prompt needs the same outline for every writer. Keep only what comes from the text.
const outlines = new WeakMap<SourceStore, FileValues<Pick<OwnPage, "pages" | "headings">>>();

export interface OwnPage {
  /** The source id, for example yours-02. */
  id: string;
  /** The short name claims cite. */
  short: string;
  title: string;
  /** Where the file was inside the zip or folder it came from, with that zip's or folder's name at the top ("Biology/Part 4/Week 2/lecture.pdf"); null for a file given alone. */
  path: string | null;
  characters: number;
  /** The page count of a PDF; null for other files. */
  pages: number | null;
  /** The file's headings with their places, or an empty string when it has none. */
  headings: string;
  /** True for gap material: a file dropped on a plan's Refine area, which fills what the plan lacks and never guides it. Course material is false. */
  forGaps: boolean;
  /** True for a file that only holds facts about the course itself (a syllabus, a schedule): it says what the course covers and in what order, and no note is written from it. */
  facts?: boolean;
  /** How many pictures the file shows, when it shows any: its text marks each one's place, and read_source shows them (pictures.ts). */
  pictures?: number;
  /** How many of a PDF's pages read_source shows as printed, when it shows any (store.ts, `shownPages`). */
  shownPages?: number;
}

/**
 * The "yours" sources of a subject, in the order they were taken; `gap` holds the ids that are gap material (gapFileIds).
 * `allowed` leaves out the files the reader may not read (materials/uses.ts), so a model is never told about a file it cannot open.
 * `facts` holds the ids of the files that only hold facts about the course (factsOnlyIds).
 * A file the app keeps and cannot read has no text, so it is never one of these.
 */
export function ownPagesOf(
  store: SourceStore,
  subject: string,
  gap: ReadonlySet<string> = new Set(),
  allowed: (record: SourceRecord) => boolean = () => true,
  facts: ReadonlySet<string> = new Set(),
): OwnPage[] {
  let saved = outlines.get(store);
  if (saved === undefined) outlines.set(store, (saved = new FileValues()));
  return store
    .forSubject(subject)
    .filter((r) => r.kind === "yours" && r.unread !== true && allowed(r))
    .map((r) => {
      const outline = saved.get(store.textPath(r.id), () => {
        const text = store.text(r.id) ?? "";
        const breaks = text.split(PAGE_BREAK).length - 1;
        return { pages: breaks > 0 ? breaks + 1 : null, headings: headingOutline(text, HEADINGS_LISTED) };
      });
      return { id: r.id, short: r.short, title: r.title, path: r.path ?? null, characters: r.textLength, ...outline, forGaps: gap.has(r.id), ...((r.pictures ?? []).length > 0 ? { pictures: (r.pictures ?? []).length } : {}), ...((r.shownPages ?? []).length > 0 ? { shownPages: (r.shownPages ?? []).length } : {}), ...(facts.has(r.id) && !gap.has(r.id) ? { facts: true } : {}) };
    });
}

/** The ids of the "yours" sources of a subject, without reading their text; `allowed` as in ownPagesOf. */
export function ownPageIds(store: Pick<SourceStore, "forSubject">, subject: string, allowed: (record: SourceRecord) => boolean = () => true): string[] {
  return store
    .forSubject(subject)
    .filter((r) => r.kind === "yours" && r.unread !== true && allowed(r))
    .map((r) => r.id);
}

/** The saved pages of a subject for the first-run screen, in the order they were taken, each with its role (`gap`: the ids that are gap material); no text is read. */
export function savedPagesOf(store: Pick<SourceStore, "forSubject">, subject: string, gap: ReadonlySet<string> = new Set()): { id: string; short: string; fileName: string; path: string | null; forGaps: boolean }[] {
  return store
    .forSubject(subject)
    .filter((r) => r.kind === "yours")
    .map((r) => ({ id: r.id, short: r.short, fileName: r.fileName ?? "", path: r.path ?? null, forGaps: gap.has(r.id) }));
}

/** The pages that only hold facts about the course, and the rest, each in the order given. */
export function splitFacts(pages: readonly OwnPage[]): { facts: OwnPage[]; rest: OwnPage[] } {
  return { facts: pages.filter((p) => p.facts === true), rest: pages.filter((p) => p.facts !== true) };
}

/** The pages split by role: course material and gap material, each in the order given. */
export function splitByRole(pages: readonly OwnPage[]): { course: OwnPage[]; gap: OwnPage[] } {
  return { course: pages.filter((p) => !p.forGaps), gap: pages.filter((p) => p.forGaps) };
}

/** The lines that tell a model about the pages: one for each, with its place in the learner's folders when it has one, and its headings underneath. */
export function ownPageLines(pages: readonly OwnPage[]): string[] {
  return pages.flatMap((p) => {
    const pictures =
      p.pictures !== undefined ? `, ${p.pictures === 1 ? "1 picture" : `${p.pictures} pictures`}` : p.shownPages !== undefined ? `, ${p.shownPages === 1 ? "1 page" : `${p.shownPages} pages`} shown as printed` : "";
    const size = `${p.characters.toLocaleString("en-US")} characters${p.pages === null ? "" : `, ${p.pages} pages`}${pictures}`;
    const title = p.title === p.short ? "" : `, titled "${p.title}"`;
    const where = p.path === null ? "" : `, file path "${p.path}"`;
    return [`- ${p.id} "${p.short}"${title}${where} (${size})`, ...(p.headings === "" ? [] : [p.headings])];
  });
}

/**
 * What a planner is told when some of the pages came from a zip or a folder (so their file paths show the learner's own folders); nothing
 * when none did. A part or a week of the folders is often a section, but the folders do not bind the plan.
 */
export const FOLDER_RULE = `The pages' file paths show how the learner kept them in folders (a zip's or folder's own name comes first). Folders often show how the material is organised: a part, a unit or a week is often a section of the course, and the files in it often belong together. Use them to shape the sections where they fit the ideas, but you are not bound by them: where the teaching order or the ideas cut across the folders, follow the ideas.`;

const PICTURES_RULE = `Pictures in the learner's files. Where a file showed a picture, its saved text has a mark in square brackets, such as [Picture 3: The request path. Words in it: Client; Cache], and read_source shows you the picture itself when you read the stretch that holds its mark. A picture is part of the material: it often carries what the text around it only points at ("as the diagram shows"). The mark is the app's own, not the file's words.`;

/** What each kind of reader does with a picture, after the rule above. */
const PICTURES_USE = {
  planner: "Plan from what a picture shows as you plan from the text around it, and never give a mark as the first words of a passage.",
  writer:
    "Use what a picture shows as you use the text around it, and say it in words: the learner reads your note and does not see the picture. Never quote a mark, and never copy one into the note. A sentence that rests on a picture alone is your own sentence, with no anchor.",
} as const;

const PRINTED_RULE = `Pages shown as printed. Where a page of a learner's PDF holds a figure, maths, a table or handwriting, or is a scan, read_source shows you a picture of the page as printed, after the text of the stretch that holds it. The page's text was taken out of it by a program or written out by another model, and it can lose or misread what the page shows: a figure, the shape of a formula, a table's columns, a handwritten word. Where the picture and the text differ, the picture is right.`;

/** What each kind of reader does with a page shown as printed, after the rule above. */
const PRINTED_USE = {
  planner: "Plan from what the page shows as you plan from its text.",
  writer:
    "Use what the page shows as you use its text, and say it in words: the learner reads your note and does not see the page. Quote only words that the text and the picture of the page both have.",
} as const;

/** The lines that tell a planner or a writer about the pictures of these pages, and about pages shown as printed; empty when no page has either. */
export function pictureLines(pages: readonly OwnPage[], reader: keyof typeof PICTURES_USE): string[] {
  return [
    ...(pages.some((p) => p.pictures !== undefined) ? [`${PICTURES_RULE} ${PICTURES_USE[reader]}`, ""] : []),
    ...(pages.some((p) => p.shownPages !== undefined) ? [`${PRINTED_RULE} ${PRINTED_USE[reader]}`, ""] : []),
  ];
}

/** The lines that carry the folder rule, for a prompt whose pages are these; empty when no page has a file path. */
export function folderLines(pages: readonly OwnPage[]): string[] {
  return pages.some((p) => p.path !== null) ? [FOLDER_RULE, ""] : [];
}
