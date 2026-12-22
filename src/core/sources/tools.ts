// The three tools a model uses on saved sources (M39.2, M31.2): save_page saves a web
// page (code fetches it, never the model), search_sources searches the saved text of the
// subject's sources, and read_source reads a saved text on from a place. A stretch that
// read_source reads comes with the pictures the source shows there (pictures.ts), and with
// the pages of a PDF in it that are shown as printed, drawn from the file as it was given.
//
// A file's uses decide who reads it (materials/uses.ts): the tools find and read only the subject's own sources that this
// reader may read, so a writer of notes never sees a file marked as solutions, as a marking guide or as not used.
import { cleanText } from "../../shared/locate-quote.ts";
import * as z from "zod/v4";
import { defineAppTool, type AppTool } from "../calls/app-tools.ts";
import { UNREAD_DRAWING, unreadDrawings } from "./html-to-text.ts";
import { PageRefused, shortNameFor, takePage, type PageDeps } from "./page.ts";
import type { StudyDb } from "../db.ts";
import { readableBy } from "../materials/uses.ts";
import type { MaterialReader } from "../../shared/materials.ts";
import type { ImageFile } from "../calls/call-types.ts";
import { PAGE_BREAK } from "./pdf.ts";
import { marksIn } from "./pictures.ts";
import { drawPages } from "./render-pages.ts";
import { readSource, searchSources, type ReadResult } from "./search.ts";
import type { SourceRecord, SourceStore } from "./store.ts";

export interface SourceToolsDeps {
  store: SourceStore;
  /** The subject code the call works for: sources are saved to it and searched within it. */
  subject: string;
  /** The study record, where each file's uses are kept. */
  db: StudyDb;
  /** Who reads: a writer of notes, or a planner of the course. */
  reader: MaterialReader;
  page?: PageDeps;
  /** Only the user's own pages: the tools find and read only "yours" sources, and save_page is not offered. */
  pagesOnly?: boolean;
}

/**
 * How much the pictures of one reply may come to, by a rough count of what a model spends to see them (a picture's width times its
 * height, over 750). It guards the size of a tool's reply and leaves nothing out: a read that would pass it ends just before the
 * picture that does not fit, and says where to continue. A reply always carries at least one picture. Basis (2026-12-12): of the 342
 * pictures of one real folder of Markdown files, the largest came to about 3,500 and the middle one to about 740; the most that one
 * read of 12,000 characters held was 8 pictures, about 8,900 together, so no read of that folder ends early; and a reply's text is
 * about 3,000 on top. A PDF's page drawn as printed (1,800 pixels on its longer side) comes to about 3,000 to 3,400, so a reply
 * shows up to three pages, and a read over more of them ends before the fourth and says where to go on.
 */
export const PICTURE_ROOM = 10_000;

const pictureCost = (picture: { width: number; height: number }): number => Math.ceil((picture.width * picture.height) / 750);

/**
 * The pictures of a stretch that was read, in the text's order, each once; and where the stretch ends, which is before its own end
 * when its pictures are more than one reply carries.
 */
export function picturesOfStretch(store: SourceStore, record: SourceRecord, r: ReadResult): { end: number; numbers: number[]; images: ImageFile[] } {
  const kept = record.pictures ?? [];
  const text = kept.length === 0 ? null : store.text(record.id);
  if (text === null) return { end: r.next, numbers: [], images: [] };
  const numbers: number[] = [];
  const images: ImageFile[] = [];
  let room = PICTURE_ROOM;
  for (const mark of marksIn(text, r.from, r.next)) {
    if (numbers.includes(mark.number)) continue;
    const picture = kept.find((p) => p.number === mark.number);
    const image = picture === undefined ? null : store.picture(record.id, mark.number);
    // Words that only look like a mark have no picture.
    if (picture === undefined || image === null) continue;
    if (numbers.length > 0 && pictureCost(picture) > room) return { end: mark.at, numbers, images };
    room -= pictureCost(picture);
    numbers.push(mark.number);
    images.push(image);
  }
  return { end: r.next, numbers, images };
}

/** Where page `n` (counting from 1) of a saved PDF text starts: on the page break before it, which counts as that page (pdf.ts). */
function pageStart(text: string, n: number): number {
  let at = 0;
  for (let page = 1; page < n; page++) {
    at = text.indexOf(PAGE_BREAK, page === 1 ? 0 : at + 1);
    if (at < 0) return text.length;
  }
  return at;
}

/**
 * The pages of a stretch of a PDF that are shown as printed, drawn from the file as it was given, in order; and where the
 * stretch ends, which is just before the first such page that one reply has no room for (`lastPage` is then the page
 * before it). A page the stretch only touches is shown too, so a read that starts in the middle of a page still sees it. A
 * file that cannot be drawn shows none.
 */
export async function pagesOfStretch(
  store: SourceStore,
  record: SourceRecord,
  r: ReadResult,
): Promise<{ end: number; numbers: number[]; images: ImageFile[]; lastPage?: number }> {
  const span = r.pages;
  const wanted = span === null ? [] : (record.shownPages ?? []).filter((n) => n >= span.from && n <= span.to);
  const original = wanted.length === 0 ? null : store.original(record.id);
  if (original === null) return { end: r.next, numbers: [], images: [] };
  let room = PICTURE_ROOM;
  let refused: number | null = null;
  let drawn;
  try {
    drawn = await drawPages(original, wanted, (size) => {
      const cost = pictureCost(size);
      if (room !== PICTURE_ROOM && cost > room) return false;
      room -= cost;
      return true;
    });
  } catch {
    return { end: r.next, numbers: [], images: [] };
  }
  if (drawn.length < wanted.length) refused = wanted[drawn.length] as number;
  const text = refused === null ? null : store.text(record.id);
  const kept = { numbers: wanted.slice(0, drawn.length), images: drawn.map((d) => d.image) };
  if (refused === null || text === null) return { end: r.next, ...kept };
  return { end: pageStart(text, refused), lastPage: refused - 1, ...kept };
}

/** "3", "3 and 4", "3, 4 and 5", after a word such as "picture" or "page" in the singular or plural. */
function named(word: string, numbers: readonly number[]): string {
  if (numbers.length === 1) return `${word} ${numbers[0]}`;
  return `${word}s ${numbers.slice(0, -1).join(", ")} and ${numbers.at(-1)}`;
}

/** Headings of a saved text with their places, so a model can find a part without reading it all. */
export function headingOutline(text: string, max: number): string {
  const lines: string[] = [];
  for (const m of text.matchAll(/^.+$/gm)) {
    const heading = cleanText(m[0]);
    if (!/^#{1,4} .+/.test(heading)) continue;
    lines.push(`  ${heading.slice(0, 90)} (at ${m.index})`);
    if (lines.length >= max) break;
  }
  return lines.join("\n");
}

export function sourceTools(deps: SourceToolsDeps): AppTool[] {
  const { store, subject } = deps;
  const only = deps.pagesOnly === true ? "yours" : undefined;
  // Read at each use of a tool, so a use the learner changes while a call runs holds from the next read on.
  const allowed = (): ((record: SourceRecord) => boolean) => {
    const may = readableBy(deps.db, subject, deps.reader);
    // A page the app saved for another course may still be read by its id, as a note of that course cites it; the learner's own
    // files are read only in the course they were given to, where their uses are set.
    return (record) => (record.kind !== "yours" || record.subjects.includes(subject)) && may(record);
  };
  const savePage = defineAppTool({
    name: "save_page",
    description:
      "Saves a web page so notes can quote it. The app fetches the page and keeps its text (headings, lists, tables, code and formulas). Only HTML, plain text and Markdown pages can be saved; a page that needs JavaScript or a sign-in is refused. Quote only text that was saved this way.",
    fields: {
      url: z.string().describe("The page's web address, starting with https://"),
      short_name: z.string().optional().describe('A short name to cite the page by, for example "Python docs", "Khan Academy" or "Cambridge Grammar" (at most 40 characters).'),
    },
    run: async ({ url, short_name }) => {
      try {
        const page = await takePage(url, deps.page);
        const { record, duplicate } = store.add({
          text: page.text,
          original: page.original,
          originalExtension: page.originalExtension,
          url: page.finalUrl,
          title: page.title,
          short: shortNameFor(short_name, page.finalUrl),
          subject,
          contentType: page.contentType,
        });
        const head = `${duplicate ? "Already saved" : "Saved"} as ${record.id} ("${record.short}"): ${record.title}, ${record.textLength} characters.`;
        // A page that draws its formulas as pictures says so here, while the model can still choose a better one.
        const unread = unreadDrawings(page.text);
        const warning =
          unread === 0 ? "" : ` The app cannot read ${unread} of its formulas or drawings, because they are pictures; each is marked ${UNREAD_DRAWING}. Never guess what one says. If what you need rests on them, save another page that writes its formulas as text.`;
        const headings = headingOutline(duplicate ? store.text(record.id) ?? page.text : page.text, 12);
        return { text: `${head}${warning} Search it with search_sources or read it with read_source.${headings === "" ? "" : `\nHeadings:\n${headings}`}` };
      } catch (e) {
        if (e instanceof PageRefused) return { text: `Not saved: ${e.message}.`, isError: true };
        throw e;
      }
    },
  });

  const search = defineAppTool({
    name: "search_sources",
    description:
      "Searches the saved text of this subject's sources for the words of a query and returns up to 8 passages, each with its source id and its place (a character offset). It is a plain word search: use the words a page would use. Where a source shows a picture, its text has a mark such as [Picture 3: ...]: read that place with read_source to see the picture.",
    fields: { query: z.string().describe("The words to look for.") },
    run: async ({ query }) => {
      const passages = searchSources(store, subject, query, undefined, only, allowed());
      if (passages.length === 0) return { text: "No saved passage has those words. Try other words, or save another page with save_page." };
      return { text: passages.map((p, i) => `${i + 1}. [${p.source} "${p.short}" at ${p.at}${p.page === null ? "" : `, page ${p.page}`}]\n${p.text}`).join("\n\n") };
    },
  });

  const read = defineAppTool({
    name: "read_source",
    description:
      "Reads a saved source's text from a place on (a character offset; 0 is the start) and tells where to continue. Where the source shows a picture, the text has a mark such as [Picture 3: ...], and the reply shows you the pictures of the stretch it reads. Where a page of a PDF holds a figure, maths, a table or handwriting, the reply also shows you that page as printed.",
    fields: {
      source: z.string().describe("The source id, for example web-03."),
      from: z.number().int().optional().describe("The place to start reading; 0 by default."),
      length: z.number().int().optional().describe("How many characters to read; 6000 by default, at most 12000."),
    },
    givesPictures: true,
    run: async ({ source, from, length }) => {
      const record = store.record(source);
      const r = record === null || (only !== undefined && record.kind !== only) || !allowed()(record) ? null : readSource(store, source, from, length);
      if (r === null || record === null) return { text: `There is no saved source ${source}.`, isError: true };
      // A PDF's pages are shown as printed; a Markdown file's pictures by their marks. A source has one kind or neither.
      const asPrinted = (record.shownPages ?? []).length > 0;
      const shown = asPrinted ? await pagesOfStretch(store, record, r) : picturesOfStretch(store, record, r);
      const more = shown.end < r.total ? ` Continue with from=${shown.end}.` : " That is the end of the text.";
      const lastPage = ("lastPage" in shown ? shown.lastPage : undefined) ?? r.pages?.to;
      const pages = r.pages === null ? "" : ` Pages ${r.pages.from} to ${lastPage}; a line holding only a page-break character separates two pages.`;
      const pictures =
        shown.numbers.length === 0
          ? ""
          : asPrinted
            ? ` After this text you are shown ${named("page", shown.numbers)} as printed${shown.numbers.length === 1 ? "" : ", in that order"}.`
            : ` After this text you are shown ${named("picture", shown.numbers)} of this source, in that order.`;
      return {
        text: `[${source}, characters ${r.from} to ${shown.end} of ${r.total}.${pages}${more}${pictures}]\n${cleanText(r.text.slice(0, shown.end - r.from))}`,
        ...(shown.images.length === 0 ? {} : { images: shown.images }),
      };
    },
  });

  return deps.pagesOnly === true ? [search, read] : [savePage, search, read];
}
