// A copy may change the typography of a source. Only the comparison sees the folded spelling.
// All offsets outside this file are UTF-16 offsets in the original, including its page breaks.
export interface QuoteMatch {
  start: number;
  /** Exclusive. */
  end: number;
}

const artefacts = /[\p{Cc}\p{Co}\p{Cf}\uFFFD]/gu;

function readable(c: string): string {
  if (/[\t\n\r\f]/.test(c)) return c;
  // An invisible operator carries information even though it has no glyph.
  if (c === "\u2062") return "×";
  if (c === "\u2063") return ",";
  if (c === "\u2064") return "+";
  if (/\p{Cf}/u.test(c)) return "";
  // List marks from PDF and icon fonts. Keep their lines visible without guessing a grade.
  if (/[\u0088\uF0B7\uF00C\uF111]/.test(c)) return "•";
  return " ";
}

/** For reading, after slicing the saved text. Preserve layout, accents and ordinary punctuation.
 * The zero-width joiner and non-joiner stay: Persian words and emoji sequences need them to be
 * drawn right. Only the comparison (fold) drops them. */
export function cleanText(text: string): string {
  return text.replace(artefacts, (c) => (c === "\u200C" || c === "\u200D" ? c : readable(c)));
}

function style(c: string): string {
  if (/[‘’‚‛]/.test(c)) return "'";
  if (/[“”„‟]/.test(c)) return '"';
  if (c === "…") return "...";
  if (c === "•") return " ";
  // Restrict compatibility folding to Latin printing ligatures. Superscripts, subscripts
  // and circled numbers can change a problem.
  if (/[\uFB00-\uFB06]/.test(c)) return c.normalize("NFKC");
  return "-";
}

// Each pass records only edits that move a boundary. A dropped character belongs to neither
// neighbour. A match cannot start or end inside the expansion of a single character.
interface Edit {
  at: number;
  length: number;
  original: number;
  end: number;
}

function fold(text: string, passes?: Edit[][]): string {
  function replace(pattern: RegExp, replacement: (s: string) => string): void {
    const edits: Edit[] = [];
    let shift = 0;
    text = text.replace(pattern, (s, start: number) => {
      const value = replacement(s);
      if (passes && value.length !== s.length) {
        edits.push({ at: start + shift, length: value.length, original: start, end: start + s.length });
        shift += value.length - s.length;
      }
      return value;
    });
    if (edits.length) passes?.push(edits);
  }
  replace(artefacts, readable);
  // Compose after removing format characters, which can stand between a letter and its accent.
  const composed = text.normalize();
  if (passes && composed !== text) {
    const edits: Edit[] = [];
    let at = 0;
    for (const { segment, index } of new Intl.Segmenter().segment(text)) {
      const length = segment.normalize().length;
      if (length !== segment.length) edits.push({ at, length, original: index, end: index + segment.length });
      at += length;
    }
    passes.push(edits);
  }
  text = composed;
  replace(/[‘’‚‛“”„‟‐‑‒–—−…•\uFB00-\uFB06]/gu, style);
  replace(/\s{2,}|[^\S ]/g, () => " ");
  return text;
}

/** Equality of two complete copies, including for duplicate passages and bank problems. */
export function copyKey(text: string): string {
  return fold(text).trim();
}

function originalOffset(offset: number, edits: Edit[], start: boolean): number | null {
  const last = edits.findLast((e) => start ? e.at <= offset : e.at < offset);
  if (last === undefined) return offset;
  if (offset === last.at && last.length > 0) return last.original;
  const past = offset - last.at - last.length;
  return past < 0 ? null : last.end + past;
}

// A problem or solution must not match a fragment of a word or number. Quoted passages
// may start or finish inside a token (for example a symbol in a formula).
function fragment(key: string, start: number, end: number): boolean {
  const left = key.slice(0, start);
  const right = key.slice(end);
  const beginsWord = /^[\p{L}\p{M}\p{N}_]/u;
  const endsWord = /[\p{L}\p{M}\p{N}_]$/u;
  const copy = key.slice(start, end);
  return (beginsWord.test(copy) && endsWord.test(left))
    || (endsWord.test(copy) && beginsWord.test(right))
    || (/^\d/.test(copy) && /(?:[+-]|\d[.,])$/.test(left))
    || (/\d$/.test(copy) && /^[.,]\d/.test(right));
}

/** Prepare one saved text once when a call gives many copies to check. */
export function quoteLookup(text: string, mode: "words" | "substring" = "substring") {
  const passes: Edit[][] = [];
  const key = fold(text, passes);
  passes.reverse();
  return function* matches(quote: string): Generator<QuoteMatch> {
    const wanted = copyKey(quote);
    if (!wanted) return;
    for (let at = key.indexOf(wanted); at >= 0; at = key.indexOf(wanted, at + 1)) {
      if (mode === "words" && fragment(key, at, at + wanted.length)) continue;
      let start: number | null = at;
      let end: number | null = at + wanted.length;
      for (const edits of passes) {
        start = originalOffset(start, edits, true);
        end = originalOffset(end, edits, false);
        if (start === null || end === null) break;
      }
      if (start !== null && end !== null) yield { start, end };
    }
  };
}

/** The first occurrence, or null for a missing or empty quote. */
export function locateQuote(text: string, quote: string, mode: "words" | "substring" = "substring"): QuoteMatch | null {
  return quoteLookup(text, mode)(quote).next().value ?? null;
}
