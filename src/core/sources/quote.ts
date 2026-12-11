// Finding a quote in a saved source's text, to show it in its context. The app does not
// check quotes (M33): a claim keeps the quote and source the writer gave. This is only a
// best-effort lookup for display. Only runs of whitespace (spaces, line breaks) may differ
// between the quote and the text, because a model copies a passage that the page broke
// across lines.

export interface QuoteMatch {
  /** Where the match starts in the saved text (a character offset). */
  start: number;
  /** Where it ends, exclusive. */
  end: number;
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first place the quote occurs in the text, comparing with whitespace normalised; null when it is not there. */
export function locateQuote(text: string, quote: string): QuoteMatch | null {
  const words = quote.split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return null;
  const m = new RegExp(words.map(escapeRegex).join("\\s+"), "u").exec(text);
  return m === null ? null : { start: m.index, end: m.index + m[0].length };
}

/** The text with every run of whitespace made one space; used to tell whether two saved texts are the same. */
export function normaliseSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
