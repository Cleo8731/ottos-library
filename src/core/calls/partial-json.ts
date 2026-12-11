// Reading one string field out of a JSON object that is still being written. The model's tool call arrives in pieces
// ("{\"explanation\":\"Binary sea", then "rch halves", ...), and a screen can show the field's words as they come
// (the probing conversation streams its explanation, RD-37).

/**
 * The text of the top-level string field `field` in `partial`, as far as it has been written, or null when the field has
 * not begun yet. A cut inside an escape (a backslash with its letter still to come) leaves that escape out until it is
 * whole. Only a field of the outermost object counts, never one nested inside another value.
 */
export function partialStringField(partial: string, field: string): string | null {
  let depth = 0;
  let i = 0;
  const n = partial.length;
  while (i < n) {
    const c = partial[i] as string;
    if (c === "{" || c === "[") {
      depth += 1;
      i += 1;
    } else if (c === "}" || c === "]") {
      depth -= 1;
      i += 1;
    } else if (c === '"') {
      // A string at depth 1 that is followed by a colon is a key of the outer object.
      const read = readString(partial, i + 1);
      i = read.end;
      if (depth === 1 && read.closed && read.text === field) {
        let j = i;
        while (j < n && /\s/.test(partial[j] as string)) j += 1;
        if (partial[j] !== ":") continue;
        j += 1;
        while (j < n && /\s/.test(partial[j] as string)) j += 1;
        if (partial[j] !== '"') return null;
        return readString(partial, j + 1).text;
      }
    } else {
      i += 1;
    }
  }
  return null;
}

/** Reads a JSON string whose first character is at `start`; `end` is just past its closing quote (or the end of the text), and `closed` says whether the quote was reached. */
function readString(s: string, start: number): { text: string; end: number; closed: boolean } {
  let text = "";
  let i = start;
  while (i < s.length) {
    const c = s[i] as string;
    if (c === '"') return { text, end: i + 1, closed: true };
    if (c !== "\\") {
      text += c;
      i += 1;
      continue;
    }
    const next = s[i + 1];
    if (next === undefined) break;
    if (next === "u") {
      const hex = s.slice(i + 2, i + 6);
      if (hex.length < 4 || !/^[0-9a-fA-F]{4}$/.test(hex)) break;
      text += String.fromCharCode(parseInt(hex, 16));
      i += 6;
      continue;
    }
    const plain: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
    text += plain[next] ?? next;
    i += 2;
  }
  return { text, end: s.length, closed: false };
}
