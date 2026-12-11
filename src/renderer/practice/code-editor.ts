// The code box's keys (PD-26): Tab inserts spaces, Shift+Tab takes them away, and Enter keeps the line's indentation. The editor is a plain text
// box, so these are small pure functions over the text and the selection; the box applies the answer and puts the selection back.

export interface EditState {
  value: string;
  /** The selection's start and end, as offsets into `value`. */
  start: number;
  end: number;
}

const lineStartOf = (value: string, at: number): number => value.lastIndexOf("\n", at - 1) + 1;

/** Removes up to `width` leading spaces from the line that starts at `lineStart`; returns the text and how many spaces went. */
function takeSpaces(value: string, lineStart: number, width: number): { value: string; removed: number } {
  let n = 0;
  while (n < width && value[lineStart + n] === " ") n++;
  return { value: value.slice(0, lineStart) + value.slice(lineStart + n), removed: n };
}

/**
 * Tab and Shift+Tab. With no selection, Tab inserts spaces up to the next multiple of `width` from the line's start, and Shift+Tab removes up
 * to `width` leading spaces of the line. With a selection that spans lines, Tab indents every line it touches by `width` spaces and Shift+Tab
 * takes up to `width` spaces from each. A selection inside one line is replaced by spaces (Tab) as in any editor.
 */
export function indentEdit(state: EditState, width: number, outdent: boolean): EditState {
  const { value, start, end } = state;
  const spans = value.slice(start, end).includes("\n");
  if (!spans && start === end) {
    const lineStart = lineStartOf(value, start);
    if (!outdent) {
      const column = start - lineStart;
      const spaces = " ".repeat(width - (column % width));
      return { value: value.slice(0, start) + spaces + value.slice(end), start: start + spaces.length, end: start + spaces.length };
    }
    const took = takeSpaces(value, lineStart, width);
    const moved = Math.min(took.removed, start - lineStart);
    return { value: took.value, start: start - moved, end: start - moved };
  }
  if (!spans) {
    // Part of one line is selected: Tab replaces it with spaces; Shift+Tab changes nothing.
    if (outdent) return state;
    const column = start - lineStartOf(value, start);
    const spaces = " ".repeat(width - (column % width));
    return { value: value.slice(0, start) + spaces + value.slice(end), start: start + spaces.length, end: start + spaces.length };
  }
  // Every line the selection touches. A selection that ends at the very start of a line does not touch that line.
  const first = lineStartOf(value, start);
  const lastEnd = value[end - 1] === "\n" ? end - 1 : end;
  const lines = value.slice(first, lastEnd).split("\n");
  const pad = " ".repeat(width);
  let delta = 0;
  let startDelta = 0;
  const next = lines.map((line, i) => {
    let out = line;
    if (!outdent) out = pad + line;
    else {
      let n = 0;
      while (n < width && line[n] === " ") n++;
      out = line.slice(n);
    }
    const change = out.length - line.length;
    if (i === 0) startDelta = Math.max(change, first - start);
    delta += change;
    return out;
  });
  const tail = value.slice(lastEnd);
  return { value: value.slice(0, first) + next.join("\n") + tail, start: Math.max(first, start + startDelta), end: end + delta };
}

/** Enter keeps the indentation of the line it is pressed on, and goes one level deeper after a line that opens a block (a colon or an opening bracket). */
export function enterEdit(state: EditState, width: number): EditState {
  const { value, start, end } = state;
  const lineStart = lineStartOf(value, start);
  const before = value.slice(lineStart, start);
  const indent = /^ */.exec(before)?.[0] ?? "";
  const opens = /[:{([]\s*$/.test(before) ? " ".repeat(width) : "";
  const insert = `\n${indent}${opens}`;
  return { value: value.slice(0, start) + insert + value.slice(end), start: start + insert.length, end: start + insert.length };
}
