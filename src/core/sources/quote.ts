// Finding a quote in a saved source's text (src/shared/locate-quote.ts), and a quote's place on the page a claim names, for a saved
// PDF that repeats it.
import { escapeRegex, locateQuote, type QuoteMatch } from "../../shared/locate-quote.ts";

export { locateQuote, type QuoteMatch };

/**
 * The place of the quote in the text, on the given page of a saved PDF when it occurs there (a PDF's pages are parted by form
 * feeds, as `pdf.ts` joins them), else its first place; null when it is not there. A quote a book repeats is then shown on the page
 * the claim names.
 */
export function locateQuoteOn(text: string, quote: string, page?: number): QuoteMatch | null {
  const words = quote.split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return null;
  const pattern = new RegExp(words.map(escapeRegex).join("\\s+"), "gu");
  let first: QuoteMatch | null = null;
  for (const m of text.matchAll(pattern)) {
    const match = { start: m.index, end: m.index + m[0].length };
    first ??= match;
    if (page === undefined || !text.includes("\f")) break;
    if (pageAt(text, match.start) === page) return match;
  }
  return first;
}

/** The page (from 1) a place in a saved PDF text is on, counting the form feeds before it (one on the place itself included). */
function pageAt(text: string, offset: number): number {
  let page = 1;
  for (let at = text.indexOf("\f"); at >= 0 && at <= offset; at = text.indexOf("\f", at + 1)) page += 1;
  return page;
}

/** The text with every run of whitespace made one space; used to tell whether two saved texts are the same. */
export function normaliseSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
