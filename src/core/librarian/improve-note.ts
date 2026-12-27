// Adding to a note that is already written, from the learner's extra reading (the user, 2026-12-23). The planner that read the new
// files says which notes they add to and where (`improves`, plan.ts); this call writes the addition for one note. The note itself is
// never written again: the answer is a few pieces of text, each with the place it goes after, and code puts them in. So every word,
// anchor and claim the note had stays as it was, also words the user wrote in it by hand; lessons and questions made from the note stay
// good; and the pieces can be taken out again (`withoutPieces`).
//
// It is one more call of the note writer's job. The note with its additions passes the note writer's own checks: an anchor for every
// claim, saved sources, right arithmetic, formulas that draw. What an older note breaks already is not held against the addition.
import * as z from "zod/v4";
import { CLAIM_ANCHOR, type Claim, type ClaimsFile } from "../../shared/claims.ts";
import { figureMarks, type FiguresFile } from "../../shared/figures.ts";
import { copyKey } from "../../shared/locate-quote.ts";
import type { Note, NoteDraft } from "../../shared/notes.ts";
import type { AppTool } from "../calls/app-tools.ts";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { SourceStore } from "../sources/store.ts";
import { sourceTools } from "../sources/tools.ts";
import { claimLines } from "./trim.ts";
import { ANCHOR_RULES, MATHS_RULE, STANDS_ALONE, TRUE_AS_STATED, buildClaims, requirementLines, writerProblems, writtenNoteSchema, type CourseRequirement, type WriterCheckContext, type WrittenNote } from "./writer.ts";

// ---- Putting pieces into a note's text, and taking them out -------------------------------

/** A piece as it stands in the note: its text, and the space code put before it. */
export interface PlacedPiece {
  text: string;
  before: "\n" | "\n\n";
}

interface Stretch {
  /** Where its text starts and ends in the note. */
  start: number;
  end: number;
}

interface Block extends Stretch {
  /** The items of a list, when the block has one. */
  items: Stretch[];
}

const LIST_ITEM = /^ {0,3}(?:[-*+]|\d+[.)])\s/;
const FENCE = /^ {0,3}(```|~~~)/;
/** The line that opens a code block or a shown formula. */
const OPENING_LINE = /^ {0,3}(?:(?:```|~~~)[^\n]*|\$\$)\n/;

/** The paragraphs, lists, code blocks and shown formulas of a note, in order. A code block or a formula with a blank line in it is one block. */
function blocksOf(body: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null;
  /** What closes the code block or the formula that is open; null outside one. */
  let closes: string | null = null;
  let at = 0;
  for (const line of body.split("\n")) {
    const end = at + line.trimEnd().length;
    if (line.trim() === "" && closes === null) open = null;
    else {
      if (open === null) blocks.push((open = { start: at, end, items: [] }));
      open.end = end;
      const fence = FENCE.exec(line)?.[1] ?? null;
      if (closes !== null) {
        if (fence === closes || (closes === "$$" && line.includes("$$"))) closes = null;
      } else if (fence !== null) closes = fence;
      else if ((line.match(/\$\$/g) ?? []).length % 2 === 1) closes = "$$";
      else if (LIST_ITEM.test(line)) open.items.push({ start: at, end });
      const item = open.items.at(-1);
      if (item !== undefined) item.end = end;
    }
    at += line.length + 1;
  }
  return blocks;
}

/** The words two texts are compared by: no anchors, no list mark and no marks of bold, italic or code, and typing differences aside. */
const words = (text: string): string => copyKey(text.replace(LIST_ITEM, "").replace(/⟦c\d+⟧/g, "").replace(/[*_`]/g, ""));

/** Where in the note a piece goes, given the first words of what it follows; or what is wrong with those words. */
function placeAfter(body: string, after: string, text: string): { at: number; before: PlacedPiece["before"] } | { problem: string } {
  const isItem = LIST_ITEM.test(text);
  const blocks = blocksOf(body);
  const wanted = words(after);
  // A code block or a formula may be named by its own first words, without the line that opens it.
  const starts = (s: Stretch): boolean => {
    const own = body.slice(s.start, s.end);
    return words(own).startsWith(wanted) || words(own.replace(OPENING_LINE, "")).startsWith(wanted);
  };
  const found: { block: Block; item: Stretch | null }[] = [];
  for (const block of blocks) {
    // The first words of a list are also those of its first item: a new item then follows that item.
    const item = block.items.find(starts) ?? null;
    if (item !== null || starts(block)) found.push({ block, item });
  }
  const first = found[0];
  if (wanted === "" || first === undefined) return { problem: `No paragraph, list item or block of the note starts with "${after}". Copy its first words from the note as they stand.` };
  if (found.length > 1) return { problem: `More than one part of the note starts with "${after}". Give more of its first words.` };
  const { block, item } = first;
  if (!isItem || block.items.length === 0) return { at: block.end, before: "\n\n" };
  return { at: (item ?? (block.items.at(-1) as Stretch)).end, before: "\n" };
}

/** The note's text with the pieces put in, in the order given; the problems with their places. */
export function withPieces(body: string, pieces: readonly { after: string; text: string }[]): { body: string; placed: PlacedPiece[]; problems: string[] } {
  const placed: PlacedPiece[] = [];
  const problems: string[] = [];
  let text = body.trimEnd();
  for (const p of pieces) {
    const piece = p.text.trim();
    const place = placeAfter(text, p.after, piece);
    if ("problem" in place) {
      problems.push(place.problem);
      continue;
    }
    placed.push({ text: piece, before: place.before });
    text = text.slice(0, place.at) + place.before + piece + text.slice(place.at);
  }
  return { body: text, placed, problems };
}

/** The note's text with the pieces taken out again; null when one of them no longer stands in it as it was put in. */
export function withoutPieces(body: string, placed: readonly PlacedPiece[]): string | null {
  let text = body;
  // The last one put in comes out first, so a piece that stands inside the reach of another is found.
  for (const p of [...placed].reverse()) {
    const whole = p.before + p.text;
    const at = text.indexOf(whole);
    if (at < 0 || text.indexOf(whole, at + 1) >= 0) return null;
    text = text.slice(0, at) + text.slice(at + whole.length);
  }
  return text;
}


// ---- The call -----------------------------------------------------------------------------

const additionToNoteSchema = z.object({
  pieces: z
    .array(
      z.object({
        after: prose.min(3).describe("Where the piece goes: the first 6 to 12 words of the paragraph, list item or block of the note that it comes right after, copied from the note."),
        text: prose.min(12).describe("The Markdown text to put there: a paragraph or a few, or one item of a list written as the note's own items are. Each new claim's anchor stands at the end of its sentence."),
      }),
    )
    .describe("What you add, in the order of the note. Empty when the note already says it."),
  claims: z.array(writtenNoteSchema.shape.claims.element).describe("One entry for each new anchor: its id and what it rests on. The note's own claims are not listed again."),
  said: prose.min(10).describe('One sentence to the learner, as "you" where you speak to them: what the note has now that it did not have ("It now explains why the rule has this exception."), or, when you add nothing, why.'),
});

export type AdditionToNote = z.infer<typeof additionToNoteSchema>;

export interface ImproveInput {
  note: Note;
  claims: ClaimsFile | null;
  figures: FiguresFile | null;
  /** What the planner found that the note lacks, in its words to the learner. */
  adds: string;
  /** The passages of the extra reading, each with the text around it. */
  passages: readonly { source: string; short: string; about: string; text: string }[];
  /** Every course that holds the note, and what it needs from it. */
  courses: readonly CourseRequirement[];
  /** Concepts that build on this note, each in a note of its own. */
  builtOn: readonly { title: string; course: string }[];
  linkable: readonly { id: string; title: string }[];
}

const SYSTEM = `You are the note writer of a personal study app. A note in the learner's Library was written from their course material. The learner has also given extra reading, and a passage of it has something about this note's idea that the note lacks. You add that to the note. You do not write the note again: you give only the new pieces, and the app puts them in.

What to add:
- Read the note as the learner will, then the passages, and what stands around them (read_source). The request says what the passages were found to add. Add it where it helps someone understand or use this one idea: the reason for a rule the note only states, a proof in short, a case it passes over, an example that shows what its own does not, a mistake it does not warn about.
- Keep it small. Add what is new and nothing else, at the length the point needs and no longer. One piece is often enough. Leave out what the note says already in other words, side topics, and what belongs to a concept the request lists as building on this one.
- The note holds one idea. When what the passage has is an idea of its own, or the note turns out to say it already, add nothing and say so. That is a good answer.
- When the passage and the note disagree, add nothing on that point.
- Put each piece where a reader of the note wants it: after the statement it gives the reason for, after the example it varies, among the traps. Write it as if it had been written with the note: the same letters, words and conventions, and no new heading unless the piece starts a part the note does not have yet, whose name is then in bold like the note's own parts. Never say that something was added, or where it comes from: the anchor shows that.
- Ask for no figure.

The rules of the note's own text hold for every piece:

${TRUE_AS_STATED}

${STANDS_ALONE}

${MATHS_RULE}

${ANCHOR_RULES}
Here the numbers of the new anchors go on from the note's last one, as the request says. A new claim may reason from a claim the note has. What you take from the extra reading is quoted from it: at least one new claim rests on a quote from it.

Give the pieces by calling the output tool.`;

/** The number the next new anchor takes: past every claim the note lists and every anchor its text has. */
export function nextClaim(claims: ClaimsFile | null, body: string): number {
  const used = [...(claims?.claims ?? []).map((c) => c.id), ...[...body.matchAll(CLAIM_ANCHOR)].map((m) => m[1] as string)];
  return Math.max(0, ...used.map((id) => Number(id.slice(1)))) + 1;
}

const quoted = (text: string): string => text.trim().replace(/^/gm, "  > ");

export function improvePrompt(input: ImproveInput): string {
  const { note } = input;
  return [
    `Add to the note ${note.id}, "${note.title}", from the learner's extra reading.`,
    "",
    `What the passages add, as it was found: ${input.adds}`,
    "",
    "The passages (saved text you may quote; read_source shows more around them):",
    ...input.passages.flatMap((p) => [`--- ${p.source} "${p.short}", for: ${p.about}`, p.text]),
    "",
    "Courses holding the note and what they need from it (context only, never a source):",
    ...requirementLines(input.courses),
    "",
    ...(input.builtOn.length === 0 ? [] : ["Concepts that build on this note, each in a note of its own (teach their material there, not here):", ...input.builtOn.map((b) => `- ${b.title} (${b.course})`), ""]),
    `The note as it is now:`,
    `Terms: ${note.terms.join(", ")}`,
    `Study first: ${note.prerequisites.length === 0 ? "none" : note.prerequisites.join(", ")}`,
    quoted(note.body),
    "",
    "The claims its anchors rest on:",
    ...claimLines(input.claims),
    "",
    `Number the new anchors from c${nextClaim(input.claims, note.body)} on.`,
    "",
    "Notes that exist now (the only ids you may link to):",
    ...(input.linkable.length === 0 ? ["(none)"] : input.linkable.map((n) => `- ${n.id} ${n.title}`)),
  ].join("\n");
}

/** A saved note in the shape its writer gave it, so that the writer's checks can read it. */
function asWritten(note: Pick<Note, "terms" | "prerequisites" | "kindOf" | "followsFrom" | "body">, claims: ClaimsFile | null, figures: FiguresFile | null): WrittenNote {
  return {
    terms: note.terms,
    prerequisites: note.prerequisites,
    kindOf: note.kindOf,
    followsFrom: note.followsFrom,
    body: note.body,
    claims: (claims?.claims ?? []).map((c) => ({ id: c.id, basis: c.basis, ...(c.status === "disputed" ? { disputed: true } : {}) })),
    ...(figures === null ? {} : { figures: figures.figures.map((f) => ({ id: f.id, notice: f.notice, claims: f.claims, details: f.details })) }),
  };
}

/** Everything wrong with an addition, one plain sentence each. What the note broke before the addition is left out. */
export function additionProblems(out: AdditionToNote, input: Pick<ImproveInput, "note" | "claims" | "figures" | "passages">, ctx: WriterCheckContext): string[] {
  if (out.pieces.length === 0) return out.claims.length === 0 ? [] : ["You add no piece, so there is no new claim to list. Leave claims empty."];
  const problems: string[] = [];
  const next = nextClaim(input.claims, input.note.body);
  for (const c of out.claims) if (Number(c.id.slice(1)) < next) problems.push(`The new claim ${c.id} has a number the note uses, or used, already. Number the new anchors from c${next} on.`);
  if (out.pieces.some((p) => figureMarks(p.text).length > 0)) problems.push("A piece asks for a figure. Add text only.");
  const reading = new Set(input.passages.map((p) => p.source));
  if (!out.claims.some((c) => c.basis.kind === "quote" && reading.has(c.basis.source))) problems.push(`No new claim quotes the extra reading (${[...reading].join(", ")}). Rest at least one new claim on a quote from it.`);
  const { body, problems: places } = withPieces(input.note.body, out.pieces);
  problems.push(...places);
  if (problems.length > 0) return problems;
  const before = asWritten(input.note, input.claims, input.figures);
  const already = new Set(writerProblems(before, ctx));
  return writerProblems({ ...before, body, claims: [...before.claims, ...out.claims] }, ctx).filter((p) => !already.has(p));
}

/** What an addition put into its note, kept so that it can be taken out and put back (note-additions.ts). */
export interface AdditionChange {
  /** One sentence to the user: what the note has now that it did not have. */
  said: string;
  /** Each piece with the first words of what it goes after. */
  pieces: { after: string; text: string }[];
  /** The same pieces as they stand in the note. */
  placed: PlacedPiece[];
  claims: Claim[];
  /** The saved sources the note cites only since the addition. */
  sources: NoteDraft["sources"];
}

/** The note with an addition that passed the checks: what to save, and what to keep of it. */
export function improvedNote(out: AdditionToNote, note: Note, claims: ClaimsFile | null, sources: SourceStore): { draft: NoteDraft; claims: ClaimsFile; change: AdditionChange } {
  const { body, placed } = withPieces(note.body, out.pieces);
  const before = asWritten(note, claims, null);
  const made = buildClaims({ body, claims: [...before.claims, ...out.claims] }, sources).claims.filter((c) => out.claims.some((n) => n.id === c.id));
  const fresh = newSources(note, made, sources);
  const { author: _author, revised: _revised, ...fields } = note;
  return {
    draft: { ...fields, body, sources: [...note.sources, ...fresh] },
    claims: { claims: [...(claims?.claims ?? []), ...made] },
    change: { said: out.said, pieces: out.pieces.map((p) => ({ after: p.after, text: p.text.trim() })), placed, claims: made, sources: fresh },
  };
}

/** The sources that new claims quote and the note did not cite before. */
function newSources(note: Note, claims: readonly Claim[], sources: SourceStore): NoteDraft["sources"] {
  const has = new Set(note.sources.map((s) => s.id));
  const ids = new Set(claims.flatMap((c) => (c.basis.kind === "quote" && !has.has(c.basis.source) ? [c.basis.source] : [])));
  return [...ids].sort().map((id) => ({ id, kind: sources.record(id)?.kind ?? ("yours" as const) }));
}

export interface ImproveDeps {
  call: CallDeps;
  sources: SourceStore;
  /** The read-only tool that returns a Library note in full (library-index.ts). */
  readNote?: AppTool;
}

/** Writes the addition to one note. It reads the course's saved sources and the Library, and never the web: it adds what the extra reading has. */
export async function runImprove(deps: ImproveDeps, input: ImproveInput, ctx: WriterCheckContext): Promise<CallResult<AdditionToNote>> {
  const result = await runModelCall(deps.call, {
    job: "note_writer",
    system: SYSTEM,
    prompt: improvePrompt(input),
    shape: defineShape({
      name: "give_additions",
      description: "Give the pieces to add to the note, each with the place it goes after, and the new claims.",
      schema: additionToNoteSchema,
      extraChecks: (out) => additionProblems(out, input, ctx),
    }),
    tools: [
      ...sourceTools({ store: deps.sources, subject: ctx.subjectCode ?? ctx.noteId.slice(0, ctx.noteId.indexOf("-")), db: deps.call.db, reader: "writer" }),
      ...(deps.readNote === undefined ? [] : [deps.readNote]),
    ],
  });
  return result as CallResult<AdditionToNote>;
}
