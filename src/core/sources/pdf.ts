// Reading a PDF (M39.1). PDF.js takes each page's text; the saved text of a PDF joins its
// pages with a page-break character (a form feed) on a line of its own, so code can tell
// which page any place in the text is on, and a claim's quote can name its page.
//
// A page with no text, or almost none, is a picture of a page (a scan, or a figure). Such
// pages are not read here: `scan.ts` has a model write their text out once. Each page's
// drawing instructions also say what it shows besides plain words (page-look.ts).
import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { pageLooks, pageMarks, type PageLook, type PageMarks } from "./page-look.ts";

/** Between two pages in a saved PDF text: this character, on a line of its own. */
export const PAGE_BREAK = "\f";
const PAGE_SEPARATOR = `\n${PAGE_BREAK}\n`;

/** A page with fewer characters of text than this counts as having none. */
export const TEXTLESS_PAGE_CHARS = 20;

/** A PDF the app cannot open, with the reason in plain words. */
export class PdfUnreadable extends Error {}

export interface PdfPages {
  /** The text of each page, in order; an empty string for a page with none. */
  pages: string[];
  /** What each page shows besides plain words, in the same order. */
  looks: PageLook[];
  /** The title in the PDF's own information, or null. */
  title: string | null;
}

/** Whether a page's text is too little to count as text. */
export const isTextless = (pageText: string): boolean => pageText.replace(/\s+/g, "").length < TEXTLESS_PAGE_CHARS;

function cleanPageText(raw: string): string {
  return raw
    .replace(new RegExp(`[\\u0000${PAGE_BREAK}]`, "g"), "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Opens a PDF and takes the text of each of its pages. Throws PdfUnreadable when it cannot be opened. */
export async function readPdfPages(bytes: Uint8Array): Promise<PdfPages> {
  // PDF.js takes over the buffer it is given, so it gets a copy. Its fonts keep their names (extra properties), so maths
  // fonts can be told apart (page-look.ts).
  const loading = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0, fontExtraProperties: true });
  try {
    const pdf = await loading.promise;
    const pages: string[] = [];
    const marks: PageMarks[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let text = "";
      for (const item of content.items) if ("str" in item) text += item.str + (item.hasEOL ? "\n" : "");
      pages.push(cleanPageText(text));
      const list = await page.getOperatorList();
      marks.push(pageMarks(list, page.view, (id) => fontNameOf(page.commonObjs, id)));
      page.cleanup();
    }
    const meta = (await pdf.getMetadata().catch(() => null))?.info as { Title?: unknown } | undefined;
    const title = typeof meta?.Title === "string" && meta.Title.trim() !== "" ? meta.Title.trim() : null;
    if (pages.length === 0) throw new PdfUnreadable("it has no pages");
    return { pages, looks: pageLooks(marks), title };
  } catch (e) {
    if (e instanceof PdfUnreadable) throw e;
    const name = e instanceof Error ? e.name : "";
    if (name === "PasswordException") throw new PdfUnreadable("it is locked with a password");
    throw new PdfUnreadable("it could not be opened as a PDF");
  } finally {
    await loading.destroy().catch(() => undefined);
  }
}

/** A loaded font's name ("ABCDEF+CMMI10"); null when PDF.js has not loaded it or kept no name. */
function fontNameOf(objects: { get(id: string): unknown }, id: string): string | null {
  try {
    const name = (objects.get(id) as { name?: unknown } | null)?.name;
    return typeof name === "string" ? name : null;
  } catch {
    return null;
  }
}

/** The saved text of a PDF: its pages in order, a page break between each two. */
export function joinPages(pages: readonly string[]): string {
  return pages.join(PAGE_SEPARATOR);
}

/** Which page (counting from 1) a place in a saved PDF text is on (a place on a page break is on the page after it); null when the text has no page breaks. */
export function pageAt(text: string, offset: number): number | null {
  const first = text.indexOf(PAGE_BREAK);
  if (first < 0) return null;
  let page = 1;
  for (let at = first; at >= 0 && at <= offset; at = text.indexOf(PAGE_BREAK, at + 1)) page += 1;
  return page;
}

/** A PDF opened for cutting pages out of it. */
export class PdfSplitter {
  private readonly doc: PDFDocument;

  private constructor(doc: PDFDocument) {
    this.doc = doc;
  }

  static async open(bytes: Uint8Array): Promise<PdfSplitter> {
    try {
      return new PdfSplitter(await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }));
    } catch {
      throw new PdfUnreadable("its pages could not be cut out to be read");
    }
  }

  /** A new PDF of just these pages (counting from 1), in this order. */
  async pages(numbers: readonly number[]): Promise<Uint8Array> {
    const out = await PDFDocument.create();
    for (const page of await out.copyPages(this.doc, numbers.map((n) => n - 1))) out.addPage(page);
    return out.save();
  }
}
