// The figures of the texts the app keeps in its database: a lesson, a Review question, a Practice item (shared/figures.ts).
// A note's figures are files beside the note (notes/store.ts); these are rows, because the text they belong to is a row.
//
// Two tables. `figure_texts` has one row for each text that has a figure: the text as the figure writer reads it, so a figure
// can be drawn, or drawn again, from this file alone. `text_figures` has one row for each figure: what its writer asked for
// and, once it is drawn, the drawing.
import { systemClock, timestamp, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { FigureDrawing, NoteFigure } from "../../shared/figures.ts";

/** A kept text as the figure writer reads it. */
export interface KeptText {
  /** The course's code, for the course's own words on figures; "" when the text belongs to no one course. */
  subject: string;
  /** The text's name, such as the concept's title. */
  title: string;
  /** One line that says what kind of text it is, and which part of it the learner sees only after answering. */
  about: string;
  /** The text, with each figure's mark where the figure goes. */
  text: string;
}

/** A figure to keep: what was asked, and its drawing when there is one already. */
export interface NewKeptFigure {
  figure: NoteFigure;
  svg?: string;
}

/** A figure's row without its drawing's SVG, which only the page that shows it reads. */
interface Row {
  figure_id: string;
  request: string;
  tikz: string | null;
  drawn_by: string | null;
  drawn_effort: string | null;
  drawn_at: string | null;
}

/** What `request` holds: the figure without its id and its drawing. */
type Stored = Omit<NoteFigure, "id" | "drawn">;

const figureOf = (r: Row): NoteFigure => {
  const stored = JSON.parse(r.request) as Stored;
  return {
    id: r.figure_id,
    ...stored,
    ...(r.tikz === null ? {} : { drawn: { tikz: r.tikz, by: r.drawn_by ?? "", effort: r.drawn_effort ?? "", at: r.drawn_at ?? "" } }),
  };
};

const storedOf = (f: NoteFigure): Stored => {
  const { id: _id, drawn: _drawn, ...stored } = f;
  return stored;
};

/** Keeps a text with its figures. A figure given with its drawing is kept as drawn; one without waits to be drawn. */
export function keepText(db: StudyDb, owner: string, text: KeptText, figures: readonly NewKeptFigure[], clock: Clock = systemClock): void {
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO figure_texts (owner, subject, title, about, text, kept_at) VALUES (?, ?, ?, ?, ?, ?)").run(owner, text.subject, text.title, text.about, text.text, timestamp(clock()));
    const insert = db.prepare("INSERT INTO text_figures (owner, figure_id, position, request, tikz, svg, drawn_by, drawn_effort, drawn_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    figures.forEach((f, i) => {
      const drawn = f.svg === undefined ? undefined : f.figure.drawn;
      insert.run(owner, f.figure.id, i, JSON.stringify(storedOf(f.figure)), drawn?.tikz ?? null, drawn === undefined ? null : (f.svg ?? null), drawn?.by ?? null, drawn?.effort ?? null, drawn?.at ?? null);
    });
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

/** A kept text, or null when the key names none. */
export function keptText(db: StudyDb, owner: string): KeptText | null {
  return (db.prepare("SELECT subject, title, about, text FROM figure_texts WHERE owner = ?").get(owner) as KeptText | undefined) ?? null;
}

/** A kept text's figures, in the order of their marks. */
export function keptFigures(db: StudyDb, owner: string): NoteFigure[] {
  const rows = db.prepare("SELECT figure_id, request, tikz, drawn_by, drawn_effort, drawn_at FROM text_figures WHERE owner = ? ORDER BY position").all(owner) as unknown as Row[];
  return rows.map(figureOf);
}

/** A drawn figure's SVG document, or null when the figure is not drawn. */
export function keptSvg(db: StudyDb, owner: string, figureId: string): string | null {
  return (db.prepare("SELECT svg FROM text_figures WHERE owner = ? AND figure_id = ?").get(owner, figureId) as { svg: string | null } | undefined)?.svg ?? null;
}

/** The keys of the kept texts that have a figure with no drawing, or one of the given figures (those the learner asked to have drawn again). */
export function keptOwnersToDraw(db: StudyDb, again: readonly string[]): string[] {
  const undrawn = (db.prepare("SELECT DISTINCT owner FROM text_figures WHERE svg IS NULL ORDER BY owner").all() as { owner: string }[]).map((r) => r.owner);
  return [...new Set([...undrawn, ...again])];
}

/** Keeps a figure's drawing. `asks`, when given, is everything the learner has asked of the figure. */
export function saveKeptDrawing(db: StudyDb, owner: string, figureId: string, drawing: FigureDrawing, svg: string, asks?: readonly string[]): void {
  const row = db.prepare("SELECT request FROM text_figures WHERE owner = ? AND figure_id = ?").get(owner, figureId) as { request: string } | undefined;
  if (row === undefined) throw new Error(`${owner} has no figure ${figureId}`);
  const stored = JSON.parse(row.request) as Stored;
  if (asks !== undefined && asks.length > 0) stored.asks = [...asks];
  db.prepare("UPDATE text_figures SET request = ?, tikz = ?, svg = ?, drawn_by = ?, drawn_effort = ?, drawn_at = ? WHERE owner = ? AND figure_id = ?").run(JSON.stringify(stored), drawing.tikz, svg, drawing.by, drawing.effort, drawing.at, owner, figureId);
}
