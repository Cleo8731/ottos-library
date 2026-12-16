// The parts of a note's text, for the note page's outline and the breaks between its parts (the user, 2026-12-16). The note writer
// writes every note in one order (core/librarian/writer.ts): an opening paragraph, then "**Why it matters.**", "**Definition.**",
// "**Example.**", "**Key insight.**" (for a pattern) and "**Traps.**", each starting a paragraph of its own. A part
// runs from its opening paragraph to the next part's, so a part may hold several paragraphs, a list, a formula or a figure. The text
// before the first part is the Overview. A note with no such paragraph (one the user wrote in their own way) is one part.

export interface NotePart {
  /** What the outline calls the part: "Overview", or the part's own opening words ("Why it matters"). */
  name: string;
  /** The id of the part's place on the page, which the outline scrolls to. */
  anchor: string;
  /** The part's Markdown. */
  text: string;
}

/** The parts the writer opens a paragraph with, as the outline names them. */
const NAMES: readonly [RegExp, string][] = [
  [/^why it matters$/i, "Why it matters"],
  [/^definition$/i, "Definition"],
  [/^example\b/i, "Example"],
  [/^key insight$/i, "Key insight"],
  [/^traps?$/i, "Traps"],
];

/** A paragraph's bold opening words ("**Definition.**", "**Example (made-up example).**"). */
const BOLD_LEAD = /^\*\*([^*\n]+?)[.:]?\*\*/;
/** A line that opens or closes a code block. */
const FENCE = /^ {0,3}(```|~~~)/;

/** The part a line opens, when it is the first line of a paragraph; null when it opens none. */
function partOpened(line: string): string | null {
  const bold = BOLD_LEAD.exec(line)?.[1]?.trim();
  if (bold === undefined) return null;
  return NAMES.find(([pattern]) => pattern.test(bold))?.[1] ?? null;
}

/** The anchor of a part, unique on the page: "note-part-why-it-matters", with "-2" after a second part of one name. */
function anchorOf(name: string, taken: Set<string>): string {
  const base = `note-part-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  let anchor = base;
  for (let n = 2; taken.has(anchor); n++) anchor = `${base}-${n}`;
  taken.add(anchor);
  return anchor;
}

/**
 * The note's parts, in order. A part opens only at the start of a paragraph outside a code block or a displayed formula, so the
 * same words inside a list, a code block or a sentence open nothing. An empty Overview (a note that opens with a part) is left out.
 */
export function noteParts(body: string): NotePart[] {
  const lines = body.split("\n");
  const starts: { line: number; name: string }[] = [{ line: 0, name: "Overview" }];
  let inCode = false;
  let inMath = false;
  let blankBefore = true;
  lines.forEach((line, i) => {
    if (FENCE.test(line)) inCode = !inCode;
    else if (!inCode && (line.match(/\$\$/g)?.length ?? 0) % 2 === 1) inMath = !inMath;
    else if (!inCode && !inMath && blankBefore) {
      const name = partOpened(line);
      if (name !== null) starts.push({ line: i, name });
    }
    blankBefore = line.trim() === "";
  });
  const taken = new Set<string>();
  return starts
    .map((start, k) => ({ name: start.name, text: lines.slice(start.line, starts[k + 1]?.line ?? lines.length).join("\n").trim() }))
    .filter((part) => part.text !== "")
    .map((part) => ({ ...part, anchor: anchorOf(part.name, taken) }));
}
