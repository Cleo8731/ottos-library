// Which section of a saved source a quote stands in: the headings above it, outermost first, as a reference names the section of a
// web page that has no page numbers ("Binary search › How fast it is"). A saved text marks its headings the way Markdown does
// ("## Binary search"; html-to-text.ts writes them so). A page's one top heading is its own title, which the citation already
// names, so it is left out; a text with several top headings uses them as sections. Lines inside a block of code are not headings.
import { cleanText } from "../../shared/locate-quote.ts";
import { locateQuoteOn } from "./quote.ts";

/** A heading's words without what pages hang on them: a link mark (🔗, ¶, §, #) at either end, a link's address, bold or italics. */
function headingWords(raw: string): string {
  return raw
    .replace(/\[((?:[^[\]]|\[[^[\]]*\])*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/^[\s🔗¶§#]+|[\s🔗¶§#]+$/gu, "")
    .trim();
}

/** The headings a place in a saved text stands under, outermost first; empty when it stands under none. */
export function sectionAt(text: string, offset: number): string[] {
  const headings: { at: number; level: number; words: string }[] = [];
  let fence: string | null = null;
  let at = 0;
  for (const raw of text.split("\n")) {
    const line = cleanText(raw);
    const opener = /^\s*(```|~~~)/.exec(line)?.[1];
    if (opener !== undefined) fence = fence === null ? opener : fence === opener ? null : fence;
    else if (fence === null) {
      const h = /^(#{1,6})[ \t]+(.+)$/.exec(line);
      if (h?.[1] !== undefined && h[2] !== undefined) {
        const words = headingWords(h[2]);
        if (words !== "") headings.push({ at, level: h[1].length, words });
      }
    }
    at += raw.length + 1;
  }
  const titleOnly = headings.filter((h) => h.level === 1).length === 1;
  const path: { level: number; words: string }[] = [];
  for (const h of headings) {
    if (h.at >= offset) break;
    if (h.level === 1 && titleOnly) continue;
    while (path.length > 0 && (path[path.length - 1] as { level: number }).level >= h.level) path.pop();
    path.push(h);
  }
  return path.map((h) => h.words);
}

/** The section a quote stands in, found on its page when it has one; null when the text does not hold the quote. */
export function sectionOfQuote(text: string, quote: string, page?: number): string[] | null {
  const found = locateQuoteOn(text, quote, page);
  return found === null ? null : sectionAt(text, found.start);
}
