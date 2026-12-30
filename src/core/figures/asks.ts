// How the writer of a lesson, a Review question or a Practice problem asks for a figure, and the checks on what it asked
// (the user, 2026-12-13). The way is the note writer's: a mark on a line of its own in the text, ![what it shows](figure:f1),
// and one entry in the answer's figures list for each mark. Two things are added for these texts. An entry may say what the
// figure must hide, because the learner is asked to find it. And a mark may show a drawn figure of a note unchanged, by the one
// name that figure has everywhere, ![what it shows](figure:cd-01.f2): it needs no entry and no drawing call.
//
// The writers are told in their own instructions when a figure fits; nothing here names a number of figures. Whether a new
// figure can be drawn now, and which drawn figures the notes have, is said in each request (`figuresSection`).
import * as z from "zod/v4";
import { prose } from "../calls/output-shape.ts";
import { FIGURE_ID, figureLine, figureMarks, noteFigureOf, readFigures, type FigureAsk, type NoteFigureOffer } from "../../shared/figures.ts";

/** What a writer's request says about figures: whether a new one can be drawn, and the notes' drawn figures. */
export interface FigureChoices {
  canDraw: boolean;
  offers: readonly NoteFigureOffer[];
}

/** No figure of any kind: for a call made where the app has no figures service. */
export const NO_FIGURES: FigureChoices = { canDraw: false, offers: [] };

/** The figures list of a writer's answer: its new figures. */
export const figureAsksSchema = z
  .array(
    z.object({
      id: z.string().regex(FIGURE_ID, "a figure id looks like f1"),
      notice: prose.describe("What the learner should notice in the figure, in a sentence or two."),
      details: prose.describe("The names, values, equations, data and relations of your text that the figure must use exactly, copied from it. Empty when notice already holds them."),
      hidden: prose.describe("What the figure must not show or give away, because the learner is asked to predict it, remember it or work it out. Empty when nothing is hidden."),
    }),
  )
  .optional()
  .describe("Only when your text has a line for a new figure: one entry for each. A note's drawn figure needs none. Leave the list out when there is no new figure.");

/** The least a figure's mark says of what the figure shows: a few words, so a screen reader has something to read. */
const FIGURE_WORDS_MIN = 8;

/** The marks of some pieces of text, in the pieces' order. */
export function marksIn(parts: readonly string[]): { id: string; shows: string }[] {
  return parts.flatMap((text) => figureMarks(text).map((m) => ({ id: m.id, shows: m.shows })));
}

/**
 * What is wrong with the figures' marks in some pieces of text, held against the ids of the figures list: the marks and the
 * list must match one to one, and each mark is a paragraph of its own, outside code, with words that say what it shows. A line
 * meant as a figure's line that the page would not draw is one problem that says why (`readFigures`), and its figure is not
 * also said to be missing.
 */
export function markProblems(parts: readonly string[], askedIds: readonly string[]): string[] {
  const problems: string[] = [];
  const read = parts.map((text) => ({ text, ...readFigures(text) }));
  // A mark in code is no figure for the page: it is refused once, as code, and counts neither as a line nor as a missing one.
  const markIds = read.flatMap((r) => r.marks.filter((m) => !m.inCode).map((m) => m.id));
  const told = new Set([...read.flatMap((r) => r.slips.map((s) => s.id)), ...read.flatMap((r) => r.marks.filter((m) => m.inCode).map((m) => m.id))]);
  for (const id of new Set(markIds.filter((id, i) => markIds.indexOf(id) !== i))) problems.push(`The figure ${id} has two lines in the text; each figure has one.`);
  for (const id of new Set(askedIds.filter((id, i) => askedIds.indexOf(id) !== i))) problems.push(`The figure id ${id} is used twice in the figures list.`);
  for (const id of new Set(markIds)) if (!askedIds.includes(id)) problems.push(`The text has a line for the figure ${id} but the figures list has no ${id}.`);
  for (const id of new Set(askedIds)) if (!markIds.includes(id) && !told.has(id)) problems.push(`The figures list has ${id} but the text has no line ![what the figure shows](figure:${id}).`);
  for (const { text, marks, slips } of read) {
    for (const m of marks) {
      // The lines round the mark: a figure is a paragraph of its own, so the page can draw it as a block.
      const lineStart = text.lastIndexOf("\n", m.at - 1) + 1;
      const lineEnd = text.indexOf("\n", m.end) === -1 ? text.length : text.indexOf("\n", m.end);
      const before = text.slice(lineStart, m.at);
      const lines = text.split("\n");
      const row = text.slice(0, m.at).split("\n").length - 1;
      const alone = before.trim() === "" && text.slice(m.end, lineEnd).trim() === "" && (lines[row - 1] ?? "").trim() === "" && (lines[row + 1] ?? "").trim() === "";
      if (m.inCode) {
        problems.push(`The line of the figure ${m.id} is inside code; a figure's line stands between paragraphs of text.`);
        continue;
      }
      if (!alone) problems.push(`The figure ${m.id} is not on a line of its own; put ![...](figure:${m.id}) alone on its line, with a blank line before and after it.`);
      // Four spaces or a tab before it make the line code, which the page shows as text.
      else if (before.replace(/\t/g, "    ").length >= 4) problems.push(`The line of the figure ${m.id} is indented, which makes it code; start it at the beginning of its line.`);
      if (m.shows.length < FIGURE_WORDS_MIN) problems.push(`The line of the figure ${m.id} does not say what the figure shows; write it in a few words between the square brackets.`);
    }
    for (const s of slips) problems.push(`The figure line "${s.line.trim()}" would not be drawn: ${s.why}.`);
  }
  return problems;
}

/** Every piece of text under a value, however deep: the pieces of an answer key, for the check that none holds a figure's line. */
export function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(textsIn);
  return [];
}

/** A piece of text where a figure's line may not stand, with its name for the writer ("an option", "a heading"). */
export interface NoFigureField {
  where: string;
  text: string;
}

/**
 * What is wrong with the figures a writer of a lesson, a question or a problem asked for. `parts` are the pieces of its text
 * where a figure's line may stand; `elsewhere` are the pieces where it may not.
 */
export function askProblems(asks: readonly FigureAsk[] | undefined, parts: readonly string[], elsewhere: readonly NoFigureField[], choices: FigureChoices): string[] {
  const asked = asks ?? [];
  // A note's drawn figure is named in its line alone, so its name counts as asked for.
  const ofNotes = [...new Set(marksIn(parts).map((m) => m.id).filter((id) => noteFigureOf(id) !== null))];
  const problems = markProblems(parts, [...asked.map((a) => a.id), ...ofNotes]);
  for (const name of ofNotes)
    if (!choices.offers.some((o) => o.name === name)) problems.push(`The text shows figure:${name}, which is not in the request's list of drawn figures. Copy the line of one that is there, or take the line out.`);
  // A figure's line, or a slip at one, outside code: a figure's syntax shown inside code is a code example, not a figure.
  const stray = new Set(elsewhere.filter((f) => {
    const { marks, slips } = readFigures(f.text);
    return marks.some((m) => !m.inCode) || slips.length > 0;
  }).map((f) => f.where));
  for (const where of stray) problems.push(`A figure's line cannot stand in ${where}. Move it to a place where a figure may stand, or take it out.`);
  for (const a of asked) {
    if (!choices.canDraw) problems.push(`No new figure can be drawn now, as the request says. Take the figure ${a.id} out, with its line, and say in words what it would have shown.`);
    else if (a.notice.trim().length < 10) problems.push(`The figure ${a.id} does not say what the learner should notice in it (notice).`);
  }
  return problems;
}

/** The lines of a writer's request that say which figures it may use. `text` names what is written: "lesson", "question", "problem". */
export function figuresSection(choices: FigureChoices, text: string, heading = "## Figures"): string {
  const offers = choices.offers.map((o) => `${figureLine(o.shows, o.name)}\nThe learner should notice: ${o.notice}\nIt is drawn from this:\n\`\`\`tikz\n${o.tikz.trim()}\n\`\`\``);
  const lines = [heading];
  if (choices.canDraw) lines.push(`A new figure can be drawn for this ${text}.`);
  else lines.push(offers.length === 0 ? `No figure can be drawn now. Write this ${text} without one.` : `No new figure can be drawn now. Ask for none; you may show a drawn figure from the list below unchanged.`);
  if (offers.length > 0) lines.push("Drawn figures of the notes. To show one unchanged, copy its line into your text. What each is drawn from says everything on it, each label too:");
  return [lines.join("\n"), ...offers].join("\n\n");
}

/** How every one of these writers writes a figure's line and its entry; the place a line may stand is said by each writer's own instructions. */
export const FIGURE_HOW = `You do not draw a figure: a figure writer draws it afterwards, from your request and your text. Where a figure goes, write a line of its own, with a blank line before and after it: ![what the figure shows](figure:f1). The words between the square brackets say in a few words what the figure shows, with the names, values and notation that help a reader see what it shows: square brackets in pairs may stand in them, as in ![The array [2, 3, 6] with its middle value marked](figure:f1); write a square bracket that has no partner as \\[ or \\]. Number your new figures f1, f2 in order. For each new figure's line, give one entry in figures: what the learner should notice in the figure (notice), your text's own names and values that it must use exactly (details), and what it must not show (hidden; empty when nothing is hidden), which the words of its line do not give away either. The request says whether a new figure can be drawn now, and lists the notes' drawn figures, each with its own line and with what it is drawn from. To show one of those unchanged, copy its line; it keeps its own name and needs no entry in figures.`;
