// Reading the pages of a scanned PDF (M39.1): a model reads the pages once and writes their
// text out, describing each diagram or figure in words in square brackets. That text is
// saved as the source's text, so search and quotes work on it like any other source. The
// model also says what each page holds that its text can get wrong (a figure, a formula, a
// table, handwriting); a reader of the source is shown those pages as printed (the user,
// 2026-12-14; tools.ts).
//
// Which model reads the pages is the user's choice in Settings (R12). Claude gets a few
// pages cut out of the file as a small PDF, which it reads as page images; Codex takes
// pictures only, so the same pages are drawn as images first (render-pages.ts). Each call
// is a `pdf_reader` job, logged like every other call. A big scan takes many calls, so the
// caller hears of each batch as it starts.
//
// These are the implementations of `PageReader` (page-reader.ts): `claudePageReader`,
// `codexPageReader`, and `pageReaderFor`, which asks the job's setting which of the two
// to use each time a file is read.
import * as z from "zod/v4";
import { runModelCall, type CallAttachment, type CallDeps } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { describeOutage } from "../calls/outage.ts";
import { resolveSetting } from "../calls/settings.ts";
import { ScanFailed, type PageReader, type ReadPage } from "./page-reader.ts";
import { PdfSplitter } from "./pdf.ts";
import { renderPages } from "./render-pages.ts";

/** Pages in one call: enough text for one answer, few enough that the answer stays whole. */
export const PAGES_PER_CALL = 5;
/** A batch whose cut-out PDF, or whose pictures together, are bigger than this is split in two. */
const MAX_BATCH_BYTES = 18_000_000;

/** What the pages are sent as: a PDF excerpt (Claude), or one picture for each page (Codex). */
type Medium = "pdf" | "images";

export interface ScanDeps {
  call: CallDeps;
  /** Called as each batch starts, with the first page of the batch (counting from 1). */
  onBatch?: (firstPage: number) => void;
  /** Called with each batch's pages as soon as the batch is read (see PageReadRequest.onRead). */
  onRead?: (pages: ReadonlyMap<number, ReadPage>) => void;
}

/** What a page may hold that its written-out text can get wrong. */
const PAGE_HOLDS = ["figure", "formula", "table", "handwriting"] as const;

const pageSchema = z.object({
  page: z.number().int().describe("The page's position in the excerpt: 1 for the first page you were given, 2 for the second, and so on."),
  text: z.string().max(30_000).describe("The page's text, written out as printed, with each figure described in square brackets. An empty string for a page with nothing on it."),
  holds: z
    .array(z.enum(PAGE_HOLDS))
    .describe('What the page holds that a written-out copy can get wrong: "figure" for any diagram, chart, graph or photograph; "formula" for maths written in symbols; "table" for a table; "handwriting" for handwritten words or marks. An empty list for a page of printed words only.'),
});

/** What Claude gives back for one batch: the text of each page. */
export const scanShape = (pageCount: number) =>
  defineShape({
    name: "give_page_text",
    description: "Give the written-out text of every page of the excerpt.",
    schema: z.object({ pages: z.array(pageSchema).describe("One entry for every page of the excerpt, in order.") }),
    extraChecks: ({ pages }) => {
      const problems: string[] = [];
      const seen = pages.map((p) => p.page).sort((a, b) => a - b);
      for (let i = 1; i <= pageCount; i++) if (!seen.includes(i)) problems.push(`There is no entry for page ${i} of the excerpt.`);
      for (const n of new Set(seen.filter((p, i) => p < 1 || p > pageCount || seen.indexOf(p) !== i))) problems.push(`The page number ${n} is out of range or used twice; the excerpt has pages 1 to ${pageCount}.`);
      return problems;
    },
  });

const SYSTEM = `You turn the pages of a scanned book, paper or set of notes into text for a personal study app. The pages come as a small PDF; some or all of them are pictures of pages. Another reader's quotes will be taken from your text, so it must be faithful.

For every page:
- Write out all of the text exactly as printed, in reading order, with the printed wording, spelling and numbers. Do not summarise, correct, translate or explain anything.
- Use light Markdown where the page has the structure: a "#" line for a heading, "-" for a list item, pipe rows for a table, a fenced block for code, and $...$ for a formula (LaTeX). Join a word that is split by a line break. Leave out running headers and footers and the printed page number.
- Describe each diagram, figure, chart, graph or photograph in words, in square brackets, where it sits on the page. Start with its label and caption if it has them, then say what it shows so a learner could understand it without seeing it: its parts, their labels and values, and how they connect. For example: [Figure 2.3, "A binary search tree": a tree with root 8; the left child of 8 is 4 and the right child is 12; 4 has children 2 and 6.] or [Figure 7, "Cross-section of a leaf": a waxy layer on top, then a row of tightly packed cells, then loose cells with air gaps; small pores, labelled stomata, open on the lower surface.] Describe only what is there.
- Write [unreadable] where you cannot read something. A page with nothing on it gets an empty text.
- Say what the page holds that a written-out copy can get wrong: a figure (any diagram, chart, graph or photograph), a formula, a table, or handwriting. Later readers are shown those pages as printed, beside your text.
Add no comments of your own.`;

/** "page 4", "pages 1 to 5" for pages in a row, or "pages 1, 2, 5" otherwise. */
function describePages(numbers: readonly number[]): string {
  if (numbers.length === 1) return `page ${numbers[0]}`;
  const inARow = numbers.every((n, i) => i === 0 || n === (numbers[i - 1] as number) + 1);
  return inARow ? `pages ${numbers[0]} to ${numbers.at(-1)}` : `pages ${numbers.join(", ")}`;
}

function prompt(fileName: string, numbers: readonly number[], medium: Medium): string {
  const where = describePages(numbers);
  const what = medium === "pdf" ? "The attached PDF is an excerpt of" : "The attached pictures are the pages of";
  return `${what} "${fileName}" with ${numbers.length} page${numbers.length === 1 ? "" : "s"} (${where} of the whole file), in that order. Write out each page's text and describe its figures as instructed, and give the pages by calling the output tool.`;
}

/** One sentence on why a failed call failed, for the user. */
function whyFailed(result: { outcome: string; reason: string; outage?: Parameters<typeof describeOutage>[0] }, who: string): string {
  if (result.outage !== undefined) return describeOutage(result.outage);
  if (result.outcome === "declined") return result.reason;
  if (result.outcome === "timeout") return `${who} took too long to answer.`;
  return `${who}'s answer could not be used.`;
}

type BatchHooks = Pick<Parameters<PageReader["read"]>[0], "onBatch" | "onRead">;

const scanDeps = (call: CallDeps, hooks: BatchHooks): ScanDeps => ({
  call,
  ...(hooks.onBatch === undefined ? {} : { onBatch: hooks.onBatch }),
  ...(hooks.onRead === undefined ? {} : { onRead: hooks.onRead }),
});

/** The page reader that has Claude read the pages as a PDF excerpt, one `pdf_reader` call for each few pages. */
export function claudePageReader(call: CallDeps): PageReader {
  return { read: (request) => readScannedPages(scanDeps(call, request), request.fileName, request.pdf, request.pages, "pdf") };
}

/** The page reader that has Codex or Gemini read the pages as pictures, one `pdf_reader` call for each few pages. */
export function codexPageReader(call: CallDeps): PageReader {
  return { read: (request) => readScannedPages(scanDeps(call, request), request.fileName, request.pdf, request.pages, "images") };
}

/** The page reader for the model the user has chosen for the `pdf_reader` job in Settings at the time a file is read. */
export function pageReaderFor(call: CallDeps): PageReader {
  return { read: (request) => (resolveSetting(call.db, "pdf_reader").provider === "claude" ? claudePageReader(call) : codexPageReader(call)).read(request) };
}

/**
 * Has the model read the given pages (counting from 1) of a PDF and write out their text.
 * Returns each page's text, and whether it is shown as printed, by page number. Throws ScanFailed, naming the pages, when a call fails.
 */
export async function readScannedPages(deps: ScanDeps, fileName: string, bytes: Uint8Array, numbers: readonly number[], medium: Medium = "pdf"): Promise<Map<number, ReadPage>> {
  const who = medium === "pdf" ? "Claude" : "Codex";
  const splitter =
    medium === "pdf"
      ? await PdfSplitter.open(bytes).catch(() => {
          throw new ScanFailed("The scanned pages could not be cut out of the file to be read.");
        })
      : undefined;
  const out = new Map<number, ReadPage>();

  const readBatch = async (batch: readonly number[]): Promise<void> => {
    const range = describePages(batch);
    const label = `${fileName}, ${range}`;
    let attachment: CallAttachment;
    let size: number;
    if (splitter !== undefined) {
      const excerpt = await splitter.pages(batch);
      attachment = { kind: "pdf", data: excerpt, label };
      size = excerpt.byteLength;
    } else {
      const images = await renderPages(bytes, batch).catch(() => {
        throw new ScanFailed(`The ${range} could not be drawn as pictures to be read.`);
      });
      attachment = { kind: "images", images, label };
      size = images.reduce((sum, image) => sum + image.data.byteLength, 0);
    }
    if (size > MAX_BATCH_BYTES && batch.length > 1) {
      const half = Math.ceil(batch.length / 2);
      await readBatch(batch.slice(0, half));
      await readBatch(batch.slice(half));
      return;
    }
    deps.onBatch?.(batch[0] as number);
    const result = await runModelCall(deps.call, {
      job: "pdf_reader",
      system: SYSTEM,
      prompt: prompt(fileName, batch, medium),
      shape: scanShape(batch.length),
      attachments: [attachment],
    });
    if (!result.ok) throw new ScanFailed(`${who} could not read ${range}. ${whyFailed(result, who)}`);
    // A part the model could not read is as much a reason to show the page as anything it holds.
    const read = new Map(result.value.pages.map((p) => [batch[p.page - 1] as number, { text: p.text.trim(), shown: p.holds.length > 0 || p.text.includes("[unreadable]") }]));
    for (const [page, text] of read) out.set(page, text);
    deps.onRead?.(read);
  };

  for (let i = 0; i < numbers.length; i += PAGES_PER_CALL) await readBatch(numbers.slice(i, i + PAGES_PER_CALL));
  return out;
}
