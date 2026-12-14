// How the writer of a lesson, a Review question or a Practice problem asks for a figure, and the checks on what it asked
// (the user, 2026-12-13). The way is the note writer's: a mark on a line of its own in the text, ![what it shows](figure:f1),
// and one entry in the answer's figures list for each mark. Two things are added for these texts. An entry may say what the
// figure must hide, because the learner is asked to find it. And an entry may name a drawn figure of a note to show unchanged,
// which needs no drawing call.
//
// The writers are told in their own instructions when a figure fits; nothing here names a number of figures. Whether a new
// figure can be drawn now, and which drawn figures the notes have, is said in each request (`figuresSection`).
import * as z from "zod/v4";
import { FIGURE_ID, figureMarks, type FigureAsk, type NoteFigureOffer } from "../../shared/figures.ts";

/** What a writer's request says about figures: whether a new one can be drawn, and the notes' drawn figures. */
export interface FigureChoices {
  canDraw: boolean;
  offers: readonly NoteFigureOffer[];
}

/** No figure of any kind: for a call made where the app has no figures service. */
export const NO_FIGURES: FigureChoices = { canDraw: false, offers: [] };

/** The figures list of a writer's answer. */
export const figureAsksSchema = z
  .array(
    z.object({
      id: z.string().regex(FIGURE_ID, "a figure id looks like f1"),
      notice: z.string().describe("What the learner should notice in the figure, in a sentence or two. Empty with sameAs."),
      details: z.string().describe("The names, values, equations, data and relations of your text that the figure must use exactly, copied from it. Empty when notice already holds them, and with sameAs."),
      hidden: z.string().describe("What the figure must not show or give away, because the learner is asked to predict it, remember it or work it out. Empty when nothing is hidden, and with sameAs."),
      sameAs: z
        .object({ note: z.string(), figure: z.string() })
        .nullable()
        .optional()
        .describe("Only to show a drawn figure of a note unchanged: the note's id and the figure's id, from the list in the request. Leave it out for a new figure."),
    }),
  )
  .optional()
  .describe("Only when your text has a figure's line: one entry for each. Leave it out when there is no figure.");

/** The least a figure's mark says of what the figure shows: a few words, so a screen reader has something to read. */
const FIGURE_WORDS_MIN = 8;

/** A text without its code blocks and inline code, with the same length (so places still line up). */
function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

/** The marks of some pieces of text, in the pieces' order. */
export function marksIn(parts: readonly string[]): { id: string; shows: string }[] {
  return parts.flatMap((text) => figureMarks(text).map((m) => ({ id: m.id, shows: m.shows })));
}

/**
 * What is wrong with the figures' marks in some pieces of text, held against the ids of the figures list: the marks and the
 * list must match one to one, and each mark is a paragraph of its own, outside code, with words that say what it shows.
 */
export function markProblems(parts: readonly string[], askedIds: readonly string[]): string[] {
  const problems: string[] = [];
  const markIds = marksIn(parts).map((m) => m.id);
  for (const id of new Set(markIds.filter((id, i) => markIds.indexOf(id) !== i))) problems.push(`The figure ${id} has two lines in the text; each figure has one.`);
  for (const id of new Set(askedIds.filter((id, i) => askedIds.indexOf(id) !== i))) problems.push(`The figure id ${id} is used twice in the figures list.`);
  for (const id of new Set(markIds)) if (!askedIds.includes(id)) problems.push(`The text has a line for the figure ${id} but the figures list has no ${id}.`);
  for (const id of new Set(askedIds)) if (!markIds.includes(id)) problems.push(`The figures list has ${id} but the text has no line ![what the figure shows](figure:${id}).`);
  let unread = false;
  for (const text of parts) {
    const marks = figureMarks(text);
    const bare = withoutCode(text);
    // A mark the pattern does not read (a wrong id, a line break in its words) would be shown as a broken picture.
    if (text.split("](figure:").length - 1 > marks.length) unread = true;
    const lines = text.split("\n");
    for (const m of marks) {
      // The lines around the mark: a figure is a paragraph of its own, so the page can draw it as a block.
      const row = text.slice(0, m.at).split("\n").length - 1;
      const alone = /^\s*!\[[^\]\n]*\]\(figure:f\d+\)\s*$/.test(m.line) && (lines[row - 1] ?? "").trim() === "" && (lines[row + 1] ?? "").trim() === "";
      if (bare[m.at] === " ") problems.push(`The line of the figure ${m.id} is inside code; a figure's line stands between paragraphs of text.`);
      else if (!alone) problems.push(`The figure ${m.id} is not on a line of its own; put ![...](figure:${m.id}) alone on its line, with a blank line before and after it.`);
      if (m.shows.length < FIGURE_WORDS_MIN) problems.push(`The line of the figure ${m.id} does not say what the figure shows; write it in a few words between the square brackets.`);
    }
  }
  if (unread) problems.unshift("A figure's line is not written as ![what the figure shows](figure:f1), with an id such as f1 and its words on one line.");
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
  const problems = markProblems(parts, asked.map((a) => a.id));
  const stray = new Set(elsewhere.filter((f) => f.text.includes("](figure:")).map((f) => f.where));
  for (const where of stray) problems.push(`A figure's line cannot stand in ${where}. Move it to a place where a figure may stand, or take it out.`);
  for (const a of asked) {
    const from = a.sameAs ?? null;
    if (from !== null) {
      if (!choices.offers.some((o) => o.note === from.note && o.figure === from.figure))
        problems.push(`The figure ${a.id} names the figure ${from.figure} of the note ${from.note} in sameAs, which is not in the request's list of drawn figures.`);
      continue;
    }
    if (!choices.canDraw) problems.push(`No new figure can be drawn now, as the request says. Take the figure ${a.id} out, with its line, and say in words what it would have shown.`);
    else if (a.notice.trim().length < 10) problems.push(`The figure ${a.id} does not say what the learner should notice in it (notice).`);
  }
  return problems;
}

/** The lines of a writer's request that say which figures it may use. `text` names what is written: "lesson", "question", "problem". */
export function figuresSection(choices: FigureChoices, text: string, heading = "## Figures"): string {
  const offers = choices.offers.map((o) => `- note ${o.note}, figure ${o.figure}: ${o.shows}. The learner should notice: ${o.notice}`);
  const lines = [heading];
  if (choices.canDraw) lines.push(`A new figure can be drawn for this ${text}.`);
  else lines.push(offers.length === 0 ? `No figure can be drawn now. Write this ${text} without one.` : `No new figure can be drawn now. Ask for none; you may show a drawn figure from the list below unchanged.`);
  if (offers.length > 0) lines.push("Drawn figures of the notes, each of which you may show unchanged by naming it in sameAs:", ...offers);
  return lines.join("\n");
}

/** How every one of these writers writes a figure's line and its entry; the place a line may stand is said by each writer's own instructions. */
export const FIGURE_HOW = `You do not draw a figure: a figure writer draws it afterwards, from your request and your text. Where a figure goes, write a line of its own, with a blank line before and after it: ![what the figure shows](figure:f1). The words between the square brackets say in a few words what the figure shows. Number the figures f1, f2 in order. For each figure's line, give one entry in figures: what the learner should notice in the figure (notice), your text's own names and values that it must use exactly (details), and what it must not show (hidden; empty when nothing is hidden). To show a drawn figure of a note unchanged, name it in sameAs and leave the other three empty. The request says whether a new figure can be drawn now and lists the notes' drawn figures.`;
