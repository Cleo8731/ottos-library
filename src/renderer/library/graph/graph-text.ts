// Text for the graph's canvas: titles and names broken into lines no wider than a given width.
// Pure (the caller supplies the way to measure), so a test can run it.

/** A title as drawn: its lines and the width of the widest. */
export interface Label {
  lines: string[];
  width: number;
}

/** Wraps names on demand for one font and size. Names often share words, so they can share the widths of their parts too. */
export function labelsFor(maxWidth: number, maxLines: number) {
  const labels = new Map<string, Label>();
  const widths = new Map<string, number>();
  return (text: string, measure: (part: string) => number): Label => {
    const known = labels.get(text);
    if (known !== undefined) return known;
    const width = (part: string): number => {
      const saved = widths.get(part);
      if (saved !== undefined) return saved;
      const value = measure(part);
      widths.set(part, value);
      return value;
    };
    const label = labelOf(width, text, maxWidth, maxLines);
    labels.set(text, label);
    return label;
  };
}

/** Splits a title into lines no wider than maxWidth. A word wider than the line is broken by letter. */
export function wrapLabel(measure: (text: string) => number, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.length > 0 ? (lines[lines.length - 1] as string) : null;
    if (last !== null && measure(`${last} ${word}`) <= maxWidth) {
      lines[lines.length - 1] = `${last} ${word}`;
      continue;
    }
    let chunk = "";
    for (const char of word) {
      if (chunk !== "" && measure(chunk + char) > maxWidth) {
        lines.push(chunk);
        chunk = char;
      } else {
        chunk += char;
      }
    }
    if (chunk !== "") lines.push(chunk);
  }
  return lines;
}

/** A title wrapped to a width and a number of lines; what does not fit ends in an ellipsis. */
export function labelOf(measure: (text: string) => number, text: string, maxWidth: number, maxLines: number): Label {
  let lines = wrapLabel(measure, text, maxWidth);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1] as string;
    while (last.length > 1 && measure(`${last}…`) > maxWidth) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = `${last}…`;
  }
  return { lines, width: Math.max(0, ...lines.map(measure)) };
}

