// Handwriting in a Practice item done on paper (PD-27): the pen's strokes on one page or more, kept as plain numbers so they can be saved
// as JSON, drawn again when the item is reopened, and drawn into pictures for the judge. Nothing here touches the disk or a model.

/** A page's size in its own units; the window scales it to fit. A4's shape. */
export const INK_PAGE = { width: 1000, height: 1414 } as const;

/** One stroke: its points as a flat list x, y, pressure (0 to 1), in page units, and the pen's width at full pressure (a stroke saved
 * before pens had widths has none, and is drawn at the middle width). */
export interface InkStroke {
  points: number[];
  w?: number;
}

/** The handwriting of one item: its pages, each a list of strokes, oldest first. */
export interface InkDoc {
  version: 1;
  pages: InkStroke[][];
}

const isNumbers = (v: unknown): v is number[] => Array.isArray(v) && v.length % 3 === 0 && v.every((n) => typeof n === "number" && Number.isFinite(n));

/**
 * The handwriting in a value that came from outside (a saved column, a message from the window), or null when it is not well formed: a
 * wrong version, a page that is not a list of strokes, or a stroke whose numbers are not whole (x, y, pressure) triples. It copies only
 * the fields it knows, so nothing else rides along.
 */
export function readInk(value: unknown): InkDoc | null {
  if (typeof value !== "object" || value === null) return null;
  const doc = value as { version?: unknown; pages?: unknown };
  if (doc.version !== 1 || !Array.isArray(doc.pages)) return null;
  const pages: InkStroke[][] = [];
  for (const page of doc.pages as unknown[]) {
    if (!Array.isArray(page)) return null;
    const strokes: InkStroke[] = [];
    for (const stroke of page as unknown[]) {
      const points = (stroke as { points?: unknown } | null)?.points;
      if (!isNumbers(points)) return null;
      const w = (stroke as { w?: unknown }).w;
      strokes.push(typeof w === "number" && Number.isFinite(w) && w > 0 ? { points, w } : { points });
    }
    pages.push(strokes);
  }
  return { version: 1, pages };
}

/** The handwriting saved as text; null when there is none or the text is not well formed, so a bad saved value never breaks the item screen. */
export function parseInk(text: string | null): InkDoc | null {
  if (text === null) return null;
  try {
    return readInk(JSON.parse(text));
  } catch {
    return null;
  }
}
