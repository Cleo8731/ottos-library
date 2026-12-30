// The words of a page as the find bar compares them (find-page.ts gathers them): one long string, with the place on the page each of
// its characters came from. Capital letters, accents, curly quotes, long dashes and runs of spaces are evened out, so "erdos" finds
// "Erdős" and "don't" finds "don’t". The spaces beside a sign such as = or + do not matter either, since a formula, a line of code and
// a sentence each write them their own way. No DOM here, so the rules are tested without a window.

/** Parts two blocks of the page (two paragraphs, two cells): no match runs over it. */
const BREAK = "\n";
/** Room the page draws with no character for it, between a formula's signs or beside a small box in a line: a space for a search with one, and nothing for a search without. */
const GAP = "\u0001";

/** A place in one of the texts added: which text, counted from 0, and how far into it. */
export interface TextPlace {
  piece: number;
  offset: number;
}

export interface TextMatch {
  from: TextPlace;
  to: TextPlace;
}

const PLAIN: Readonly<Record<string, string>> = {
  "‘": "'",
  "’": "'",
  "ʼ": "'",
  "“": '"',
  "”": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "−": "-",
  "…": "...",
};

/** The signs that may be written with or without a space at either side. */
const SIGN = /[=+\-*/<>|^,:≤≥≠≈≡×·÷→←↔∈∉⊂⊆∪∩∧∨]/;

/** Characters that take no room: the joiners and marks a formula and a long word hold, and the hyphen shown only where a line ends. */
const NO_ROOM = /[\u00ad\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f\ufeff]/;

/** One character as it is compared: nothing, one character, or a few (the one sign "ﬁ" is an f and an i). Every kind of space is " ". */
function evened(ch: string): string {
  if (ch >= "!" && ch <= "~") return ch.toLowerCase();
  if (/\s/.test(ch)) return " ";
  if (NO_ROOM.test(ch) || /[\u0300-\u036f]/.test(ch)) return "";
  // Only letters and numbers are taken apart: a sign such as ≠ would come apart into an = with a stroke through it.
  if (!/[\p{L}\p{N}]/u.test(ch)) return PLAIN[ch] ?? ch;
  return ch
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** The words looked for, evened out like the page's. "" when there is nothing to look for. */
export function evenedQuery(query: string): string {
  let out = "";
  for (const ch of query) out += evened(ch);
  return out.replace(/ +/g, " ").trim();
}

const escaped = (ch: string): string => ch.replace(/[\\^$.*+?()[\]{}|/]/, "\\$&");

export class PageText {
  private text = "";
  private pieces = 0;
  /** For each character of `text`: the piece it came from, and where in that piece its own character begins and ends. */
  private readonly piece: number[] = [];
  private readonly start: number[] = [];
  private readonly end: number[] = [];

  /** Adds a text of the page, right after the one before it. */
  add(piece: string): void {
    let offset = 0;
    for (const ch of piece) {
      const as = evened(ch);
      const next = offset + ch.length;
      // A run of spaces is one space, also when it goes on from one text into the next.
      if (as !== " " || !this.text.endsWith(" ")) {
        for (const unit of as.split("")) this.put(unit, this.pieces, offset, next);
      }
      offset = next;
    }
    this.pieces += 1;
  }

  /** What comes next is another block of the page. */
  break(): void {
    if (this.text !== "" && !this.text.endsWith(BREAK)) this.put(BREAK, -1, 0, 0);
  }

  /** A formula leaves room here. */
  gap(): void {
    if (!this.text.endsWith(GAP)) this.put(GAP, -1, 0, 0);
  }

  /** Every place the words stand, in the page's order. */
  find(query: string): TextMatch[] {
    const words = evenedQuery(query);
    if (words === "") return [];
    let pattern = "";
    let before = "";
    // What may stand between two of the words' characters: a space where there is one, any room or none beside a sign, else nothing seen.
    const between = (a: string, b: string, spaced: boolean): string => (SIGN.test(a) || SIGN.test(b) ? `[ ${GAP}]*` : spaced ? `[ ${GAP}]+` : `${GAP}*`);
    for (const word of words.split(" ")) {
      let spaced = true;
      for (const ch of word) {
        pattern += (before === "" ? "" : between(before, ch, spaced)) + escaped(ch);
        before = ch;
        spaced = false;
      }
    }
    const matches: TextMatch[] = [];
    for (const m of this.text.matchAll(new RegExp(pattern, "gu"))) {
      const first = m.index;
      const last = first + m[0].length - 1;
      matches.push({
        from: { piece: this.piece[first] ?? 0, offset: this.start[first] ?? 0 },
        to: { piece: this.piece[last] ?? 0, offset: this.end[last] ?? 0 },
      });
    }
    return matches;
  }

  private put(ch: string, piece: number, start: number, end: number): void {
    this.text += ch;
    this.piece.push(piece);
    this.start.push(start);
    this.end.push(end);
  }
}
