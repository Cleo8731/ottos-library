// Finding a quote in a saved source's text (src/shared/locate-quote.ts), and a quote's place on the page a claim names, for a saved
// PDF that repeats it.
import { cleanText, locateQuote, quoteLookup, type QuoteMatch } from "../../shared/locate-quote.ts";

export { locateQuote, type QuoteMatch };

/**
 * The place of the quote in the text, on the given page of a saved PDF when it occurs there (a PDF's pages are parted by form
 * feeds, as `pdf.ts` joins them), else its first place; null when it is not there. A quote a book repeats is then shown on the page
 * the claim names.
 */
export function locateQuoteOn(text: string, quote: string, page?: number): QuoteMatch | null {
  let first: QuoteMatch | null = null;
  for (const match of quoteLookup(text)(quote)) {
    first ??= match;
    if (page === undefined || !text.includes("\f")) break;
    if (pageAt(text, match.start) === page) return match;
  }
  return first;
}

/** Cut the passage in saved coordinates, then clean each piece separately. Cleaning can
 * shorten a side, so its displayed length cannot tell the reader whether the source goes on. */
export function quotePassage(text: string, quote: string, context: number, page?: number) {
  const found = locateQuoteOn(text, quote, page);
  if (found === null) return null;
  return {
    at: found.start,
    before: cleanText(text.slice(Math.max(0, found.start - context), found.start)),
    text: cleanText(text.slice(found.start, found.end)),
    after: cleanText(text.slice(found.end, found.end + context)),
    cutStart: found.start > context,
    cutEnd: found.end + context < text.length,
  };
}

/** The page (from 1) a place in a saved PDF text is on, counting the form feeds before it (one on the place itself included). */
function pageAt(text: string, offset: number): number {
  let page = 1;
  for (let at = text.indexOf("\f"); at >= 0 && at <= offset; at = text.indexOf("\f", at + 1)) page += 1;
  return page;
}

/** The stable input to saved source hashes. Folding typography here could merge distinct documents. */
export function normaliseSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
