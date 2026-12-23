// The note writer (M31): one call writes one note and its claims table, researching with
// web search and the lookup tools, and may quote only text the app has saved. A note may
// explain, connect and give examples beyond its sources (M33): only a sentence that a source,
// a computation or reasoning from cited claims backs carries an anchor and a claim; a
// sentence with no anchor is the writer's own. Code checks the result inside the same call
// (the output shape's extra check), so a failure goes back to the writer once: every claim's
// source was saved, every anchor has a claim and every claim an anchor, a computed claim's
// arithmetic is right, the prerequisites exist and form no loop, and the front matter reads
// back. A claim keeps the quote the writer gave: code does not look for it in the saved text
// (M33). No model checks the note after the writer.
//
// The writer may ask for figures (the user, 2026-12-13). It does not draw one: it puts a mark on a
// line of its own where the figure goes and says what the figure must show; the figure writer
// draws it after the note is saved (figures/figures.ts). Code checks that the marks and the
// requests match one to one.
import * as z from "zod/v4";
import type { AppTool } from "../calls/app-tools.ts";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { AuthorTag } from "../calls/author.ts";
import type { NoteStore } from "../notes/store.ts";
import { parseNote, serializeNote } from "../notes/format.ts";
import { ownPageLines, pictureLines, splitByRole, type OwnPage } from "../sources/own-pages.ts";
import { sourceTools } from "../sources/tools.ts";
import type { PageDeps } from "../sources/page.ts";
import type { SourceRecord, SourceStore } from "../sources/store.ts";
import type { LearnerContext } from "../learner.ts";
import { CLAIM_ANCHOR, claimSpans, type Claim, type ClaimsFile } from "../../shared/claims.ts";
import { figureMarks, withoutFigures, type FiguresFile } from "../../shared/figures.ts";
import { markProblems } from "../figures/asks.ts";
import { NOTE_ID_PATTERN, noteIdsIn, type Note, type NoteDraft } from "../../shared/notes.ts";
import { WORKING_FUNCTIONS, checkWorking } from "./arithmetic.ts";
import { formulaProblems } from "./formula-checks.ts";
import type { Lens } from "./lenses.ts";
import { passageLines, type PassageNote } from "./sifting.ts";

// ---- The output shape ----------------------------------------------------------------

const basisSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("quote"),
    source: z.string().describe("The id of a saved source, for example web-03."),
    quote: prose.min(12).describe("A passage copied character for character from that source's saved text, so the reader can show it in its context. Long enough to carry the claim, at most a few sentences."),
    page: z.number().int().optional().describe("The page number, only for a source that has pages."),
  }),
  z.object({ kind: z.literal("computed"), detail: prose.min(3).describe('The working as arithmetic that code can check, for example "2^10 = 1024", "1^3/3 - 0^3/3 = 1/3", "0.5 / sqrt(1/3) ≈ 0.8660", "acos(sqrt(3)/2) = 30°" or "(1, 2) * (3, 4) = 11; (2*1, 2*2) = (2, 4)".') }),
  z.object({ kind: z.literal("reasoned"), from: z.array(z.string()).min(1).describe("The ids of this note's other claims that this one follows from.") }),
]);

export const writtenNoteSchema = z.object({
  terms: z.array(prose.min(1)).min(1).describe("Key terms. The first is the main one, used everywhere. Start from the plan's terms and keep alternate names for the same idea."),
  prerequisites: z.array(z.string()).describe("The ids of the notes to study first. Include every planned prerequisite you were given; add another existing note only if the text truly needs it."),
  kindOf: z.string().nullable().describe("The id of the parent idea this is a kind of, or null."),
  followsFrom: z.array(z.object({ premises: z.array(z.string()).min(1), basis: prose })).describe("Arguments: ids of notes whose ideas together give this note's idea, with a short statement of why. Usually empty."),
  // A note has no word target (the user, 2026-11-27). Its runaway guard,
  // NOTE_BODY_GUARD, is checked in writerProblems and never shown to the writer.
  body: prose.min(300).describe("The note's Markdown text with each claim's anchor, for example ⟦c1⟧, at the end of its sentence."),
  claims: z
    .array(
      z.object({
        id: z.string().regex(/^c\d+$/, "a claim id looks like c1"),
        basis: basisSchema,
        disputed: z.boolean().optional().describe("true only when trustworthy sources truly disagree about this claim and the text says so; leave it out otherwise."),
      }),
    )
    .min(2)
    .describe("One entry for every anchor in the text: its id and what it rests on."),
  figures: z
    .array(
      z.object({
        id: z.string().regex(/^f\d+$/, "a figure id looks like f1"),
        notice: prose.min(10).describe("What the learner should notice in the figure, in a sentence or two."),
        claims: z.array(z.string()).describe("The ids of this note's claims that the figure shows. Empty when it shows the example or an explanation of your own; then say which part in notice."),
        details: prose.describe("The note's names, values, equations, data and relations that the figure must use exactly, copied from the text. Empty when notice already holds them."),
      }),
    )
    .optional()
    .describe("Only when the text has a figure's line: one entry for each. Leave it out when the note has no figure."),
});

export type WrittenNote = z.infer<typeof writtenNoteSchema>;

// Runaway guards. They stop a broken answer (one that repeats itself or never ends); they are
// not sizes to write to, so they sit only here, in code, and the format the writer is given
// holds no maximum at all. Each is far above the largest real case, measured on the 93 notes
// written for the user's two courses (2026-11-30): the longest body was 7,768 characters, the
// longest quote 483, the most terms 7, the longest term 32.
// A figure's notice and details share the text guard: the longest text of the ten requests of the
// drawing test was 595 characters (2026-12-12).
export const NOTE_BODY_GUARD = 30_000;
export const NOTE_TEXT_GUARD = 6_000;
export const NOTE_TERMS_GUARD = 20;

/** The runaway guards on a written note: the body, every other piece of text, and the count of terms. */
export function noteRunawayProblems(out: WrittenNote): string[] {
  const problems: string[] = [];
  if (out.body.length > NOTE_BODY_GUARD) problems.push(`The note's text runs to ${out.body.length} characters, which looks like a runaway answer; write the note again, once, without repeating itself.`);
  if (out.terms.length > NOTE_TERMS_GUARD) problems.push(`The note has ${out.terms.length} key terms, which looks like a runaway answer; keep the terms the note really defines.`);
  const texts: [string, string][] = [
    ...out.terms.map((t, i): [string, string] => [`term ${i + 1}`, t]),
    ...out.followsFrom.map((f, i): [string, string] => [`argument ${i + 1}'s basis`, f.basis]),
    ...out.claims.flatMap((c): [string, string][] => (c.basis.kind === "quote" ? [[`claim ${c.id}'s quote`, c.basis.quote]] : c.basis.kind === "computed" ? [[`claim ${c.id}'s working`, c.basis.detail]] : [])),
    ...(out.figures ?? []).flatMap((f): [string, string][] => [
      [`figure ${f.id}'s notice`, f.notice],
      [`figure ${f.id}'s details`, f.details],
    ]),
  ];
  for (const [where, text] of texts) if (text.length > NOTE_TEXT_GUARD) problems.push(`The note's ${where} runs to ${text.length} characters, which looks like a runaway answer; give it again in its normal length.`);
  return problems;
}

export interface WriterCheckContext {
  noteId: string;
  notes: NoteStore;
  sources: SourceStore;
  /** What the plan requires: these prerequisites must be in the note. */
  plannedPrerequisites: string[];
  /** The subject codes of this library: an id with another prefix is not a note id. */
  subjectCodes: ReadonlySet<string>;
  subjectName: string;
  title: string;
  /** The code of the course the call works for: the saved sources it makes belong to it. A note's own id prefix when absent (a general note's `lib-` prefix names no course). */
  subjectCode?: string;
  /**
   * Whether a claim may rest on this saved source. A file the course marks as solutions, as a marking guide or as not used is never
   * written from, so a quote from it is refused even when the words are right. Every saved source when absent.
   */
  mayCite?: (source: SourceRecord) => boolean;
}

/** The text of a note without its code blocks and inline code, with the same length (so places still line up). */
function withoutCode(body: string): string {
  return body.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g, (m) => " ".repeat(m.length));
}

/** The claims file the checks build; the problems found on the way. */
export function buildClaims(out: Pick<WrittenNote, "body" | "claims">, sources: SourceStore, mayCite?: WriterCheckContext["mayCite"]): { claims: Claim[]; problems: string[] } {
  const problems: string[] = [];
  const claims: Claim[] = [];
  const ids = new Set(out.claims.map((c) => c.id));
  const spans = new Map(claimSpans(out.body).map((s) => [s.id, s]));
  const used = new Set<string>();
  for (const c of out.claims) {
    if (used.has(c.id)) problems.push(`The claim id ${c.id} is used twice in the claims list.`);
    used.add(c.id);
    const basis = c.basis;
    const status = c.disputed === true ? "disputed" : "cited";
    if (basis.kind === "quote") {
      const record = sources.record(basis.source);
      if (record === null) {
        problems.push(`Claim ${c.id} quotes the source "${basis.source}", which has not been saved. Use only source ids the tools gave you.`);
        continue;
      }
      if (mayCite !== undefined && !mayCite(record)) {
        problems.push(`Claim ${c.id} quotes the source "${basis.source}", which this course does not write notes from: it is marked as solutions, as a marking guide or as not used. Rest the claim on another source.`);
        continue;
      }
      // A picture's mark in a source's text is the app's own (sources/pictures.ts), so no claim rests on it.
      if (/\[Picture \d+/.test(basis.quote)) {
        problems.push(`Claim ${c.id}'s quote holds a picture's mark ("[Picture ..."), which is the app's own and not the source's words. Quote the text around it, or say what the picture shows in a sentence of your own with no anchor.`);
        continue;
      }
      claims.push({ id: c.id, basis: { kind: "quote", source: basis.source, quote: basis.quote.trim(), ...(basis.page === undefined ? {} : { page: basis.page }) }, status });
    } else if (basis.kind === "computed") {
      const wrong = checkWorking(basis.detail);
      if (wrong !== null) problems.push(`Claim ${c.id}: ${wrong}`);
      else claims.push({ id: c.id, basis: { kind: "computed", detail: basis.detail.trim() }, status });
    } else {
      const bad = basis.from.filter((f) => f === c.id || !ids.has(f));
      if (bad.length > 0) problems.push(`Claim ${c.id} reasons from ${bad.join(", ")}, which ${bad.length === 1 ? "is" : "are"} not other claims of this note.`);
      else claims.push({ id: c.id, basis: { kind: "reasoned", from: basis.from }, status });
    }
    const span = spans.get(c.id);
    if (span !== undefined && out.body.slice(span.start, span.anchorStart).trim().length < 8) problems.push(`The anchor ${c.id} has no sentence before it.`);
  }
  // A claim that reasons in a circle rests on nothing.
  const byId = new Map(claims.map((c) => [c.id, c]));
  for (const c of claims) {
    if (c.basis.kind !== "reasoned") continue;
    const seen = new Set<string>();
    const loops = (id: string): boolean => {
      if (id === c.id && seen.size > 0) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      const b = byId.get(id)?.basis;
      return b !== undefined && b.kind === "reasoned" && b.from.some(loops);
    };
    if (c.basis.from.some(loops)) problems.push(`Claim ${c.id} reasons in a circle.`);
  }
  return { claims, problems };
}

/** What is wrong with a note's figures: the marks in its text and the requests in its list must match, one to one. */
export function figureProblems(out: Pick<WrittenNote, "body" | "claims" | "figures">): string[] {
  const asked = out.figures ?? [];
  const problems = markProblems([out.body], asked.map((f) => f.id));
  const claimIds = new Set(out.claims.map((c) => c.id));
  for (const f of asked) for (const c of f.claims) if (!claimIds.has(c)) problems.push(`The figure ${f.id} names the claim ${c}, which is not a claim of this note.`);
  return problems;
}

/** The figures file of a written note: each request with the words of its mark; null when the note asks for no figure. */
export function figuresOf(out: Pick<WrittenNote, "body" | "figures">): FiguresFile | null {
  const asked = new Map((out.figures ?? []).map((f) => [f.id, f]));
  const figures = figureMarks(out.body).flatMap((m) => {
    const f = asked.get(m.id);
    return f === undefined ? [] : [{ id: m.id, shows: m.shows, notice: f.notice.trim(), claims: [...new Set(f.claims)], details: f.details.trim() }];
  });
  return figures.length === 0 ? null : { figures };
}

/** Whether adding the note's prerequisites would make a loop: the first loop's ids, or null. */
function prerequisiteLoop(id: string, prerequisites: string[], notes: readonly Note[]): string[] | null {
  const edges = new Map(notes.map((n) => [n.id, n.prerequisites]));
  edges.set(id, prerequisites);
  const visiting: string[] = [];
  const done = new Set<string>();
  const visit = (n: string): string[] | null => {
    if (done.has(n)) return null;
    const at = visiting.indexOf(n);
    if (at >= 0) return [...visiting.slice(at), n];
    visiting.push(n);
    for (const next of edges.get(n) ?? []) {
      const loop = visit(next);
      if (loop !== null) return loop;
    }
    visiting.pop();
    done.add(n);
    return null;
  };
  return visit(id);
}

/** The draft as the notes store takes it, from the writer's output and the plan's facts. */
export function draftOf(out: WrittenNote, ctx: Pick<WriterCheckContext, "noteId" | "title" | "subjectName" | "sources">, claims: readonly Claim[]): NoteDraft {
  const sourceIds = [...new Set(claims.flatMap((c) => (c.basis.kind === "quote" ? [c.basis.source] : [])))].sort();
  return {
    id: ctx.noteId,
    title: ctx.title,
    subject: ctx.subjectName,
    terms: out.terms,
    prerequisites: [...new Set(out.prerequisites)],
    followsFrom: out.followsFrom,
    kindOf: out.kindOf,
    sources: sourceIds.map((id) => ({ id, kind: ctx.sources.record(id)?.kind ?? "web" })),
    body: out.body.trim(),
  };
}

/** Everything wrong with a written note, one plain sentence each; empty when it passes. */
export function writerProblems(out: WrittenNote, ctx: WriterCheckContext): string[] {
  const problems: string[] = noteRunawayProblems(out);
  const { body } = out;

  // Anchors and claims match one to one.
  const anchors = [...body.matchAll(CLAIM_ANCHOR)].map((m) => ({ id: m[1] as string, at: m.index }));
  const anchorIds = anchors.map((a) => a.id);
  const claimIds = out.claims.map((c) => c.id);
  for (const id of new Set(anchorIds.filter((id, i) => anchorIds.indexOf(id) !== i))) problems.push(`The anchor ⟦${id}⟧ appears twice in the text; each claim has one anchor.`);
  for (const id of new Set(anchorIds)) if (!claimIds.includes(id)) problems.push(`The text has the anchor ⟦${id}⟧ but the claims list has no claim ${id}.`);
  for (const id of new Set(claimIds)) if (!anchorIds.includes(id)) problems.push(`The claims list has ${id} but the text has no anchor ⟦${id}⟧ at the end of its sentence.`);
  const bare = withoutCode(body);
  for (const a of anchors) if (bare[a.at] === " " && body[a.at] === "⟦") problems.push(`The anchor ⟦${a.id}⟧ is inside code; anchors go at the end of sentences of text.`);
  const marks = figureMarks(body);
  for (const a of anchors) if (marks.some((m) => a.at > m.at && a.at < m.end)) problems.push(`The anchor ⟦${a.id}⟧ is in the line of a figure; a figure's line has no anchor, and its claims go in the figure's claims.`);
  // Every formula draws, and holds no anchor or link (formula-checks.ts).
  problems.push(...formulaProblems(body));
  problems.push(...figureProblems(out));

  const { claims, problems: claimProblems } = buildClaims(out, ctx.sources, ctx.mayCite);
  problems.push(...claimProblems);
  if (!claims.some((c) => c.basis.kind === "quote")) problems.push("The note has no claim that quotes a saved source; at least one claim must rest on a quote.");

  // Links between notes.
  const notes = ctx.notes.list();
  const known = new Set(notes.map((n) => n.id));
  for (const id of ctx.plannedPrerequisites) if (!out.prerequisites.includes(id)) problems.push(`The planned prerequisite ${id} is missing from prerequisites.`);
  for (const id of out.prerequisites) {
    if (id === ctx.noteId) problems.push("The note lists itself as a prerequisite.");
    else if (!known.has(id)) problems.push(`The prerequisite ${id} is not a note in the Library.`);
  }
  if (out.kindOf !== null && !known.has(out.kindOf)) problems.push(`kindOf ${out.kindOf} is not a note in the Library.`);
  for (const a of out.followsFrom) for (const p of a.premises) if (!known.has(p)) problems.push(`The premise ${p} in followsFrom is not a note in the Library.`);
  const loop = prerequisiteLoop(ctx.noteId, out.prerequisites.filter((p) => p !== ctx.noteId), notes);
  if (loop !== null) problems.push(`The prerequisites form a loop: ${loop.join(" -> ")}.`);
  // A figure's words are not the note's text: they are read only in the drawing's place.
  const prose = withoutFigures(body);
  for (const id of noteIdsIn(withoutFigures(bare))) {
    const code = id.slice(0, id.indexOf("-"));
    if (ctx.subjectCodes.has(code) && NOTE_ID_PATTERN.test(id) && !known.has(id) && id !== ctx.noteId) problems.push(`The text mentions ${id}, which is not a note in the Library yet; link only to notes you were told exist.`);
  }

  // The note's shape (M30, M30.1).
  if (!/\*\*\s*traps?\b/i.test(prose) && !/^#{1,4}\s*traps?\b/im.test(prose)) problems.push('The note has no traps line: add a "**Traps.**" part listing the common mistakes, each with its correction.');
  if (!/\bexample\b/i.test(prose)) problems.push('The note has no example: add an "**Example.**" part.');

  // The front matter must read back as a valid note.
  if (problems.length === 0) {
    try {
      const draft = draftOf(out, ctx, claims);
      parseNote(serializeNote({ ...draft, author: { by: "check", at: new Date().toISOString() }, revised: [] }));
    } catch (e) {
      problems.push(`The note's front matter is not valid: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return problems;
}

export function writerShape(ctx: WriterCheckContext) {
  return defineShape({
    name: "give_note",
    description: "Give the finished note: its terms, links, Markdown text with claim anchors, and the claims table.",
    schema: writtenNoteSchema,
    extraChecks: (out) => writerProblems(out, ctx),
  });
}

/** A note that passed the writer's code checks: the draft and its claims, ready to be committed. */
export interface WrittenResult {
  draft: NoteDraft;
  claims: ClaimsFile;
  /** The figures the note asks for, to be drawn after it is saved; null when it asks for none. */
  figures: FiguresFile | null;
  author: AuthorTag;
  callId: number;
}

// ---- The request ---------------------------------------------------------------------

/** Only the requirements of a course cross into another course's writing request. */
export type CourseRequirement = Pick<Lens, "subjectName" | "depth" | "whyHere" | "needs"> & {
  /** The idea as that course's plan states it, when its plan has the concept. */
  idea?: string | undefined;
};

export function requirementLines(courses: readonly CourseRequirement[]): string[] {
  return courses.map((c) => {
    const why = c.whyHere === null ? "" : ` Why here: ${c.whyHere}`;
    const needs = c.needs === null ? "" : ` Needs: ${c.needs}`;
    const idea = c.idea === undefined ? "" : ` Its plan states the idea as: ${c.idea}`;
    return `- ${c.subjectName} (depth ${c.depth}).${idea}${why}${needs}`;
  });
}

export interface WriterInput {
  learner: LearnerContext;
  /** What the learner wants from the course, in their own words; empty or left out for a course made before the app asked. */
  wants?: string | undefined;
  subjectName: string;
  noteId: string;
  title: string;
  idea: string;
  terms: string[];
  kind: "idea" | "pattern";
  keyInsight: string | null;
  depth: string;
  depthReason: string;
  /** Other courses holding this note when writing begins, without their passages or source choices. */
  otherCourses?: readonly CourseRequirement[];
  /** Notes to study first, each with its whole text: what the learner has read, down to its example, letters and code. */
  prerequisites: { id: string; title: string; text: string }[];
  /** The more general note this one is a kind of, with its whole text. */
  kindOf: { id: string; title: string; text: string } | null;
  /** The planned passages, shown with the text around them. */
  passages: { source: string; short: string; about: string; text: string }[];
  /** What this note must deliberately set up for a later concept (M28.3). */
  setsUp: { laterTitle: string; detail: string }[];
  /** Concepts of the courses holding this note that build on it (it is their prerequisite or the idea they are a kind of). */
  builtOn?: { title: string; course: string }[];
  /** What this note builds on from an earlier note, with that note's text (M28.3). */
  buildsOn: { earlierId: string; earlierTitle: string; detail: string; text: string }[];
  /** The ids and titles of every note that exists now, which the text may link to. */
  linkable: { id: string; title: string }[];
  /**
   * Where the concept comes from: the user's own pages (a concept of an imported course), a
   * recommended addition the user ticked (written from the web), or the course plan.
   */
  origin: "pages" | "recommended" | "plan";
  /**
   * The files the user gave this subject; the writer reads them before the web. A gap file
   * (`forGaps`) is only filler for what the course material leaves out, unless this concept's
   * planned passages come from it: then it is passed as course material (forGaps false).
   */
  ownPages: readonly OwnPage[];
  /** Passages of those files judged padding, or left out at a yes: the writer builds nothing from them. */
  leftOut: readonly PassageNote[];
  /** Passages the user chose to have taught that belong to this note. */
  chosen: readonly PassageNote[];
  /** Move C (SN-8): the older note this general note is split out of, with the quotes its claims rest on; null for any other note. */
  splitFrom?: { id: string; title: string; course: string; text: string; quotes: { source: string; short: string; quote: string }[] } | null;
}

// The rules a note's every sentence follows, whether the call writes a whole note or adds to one (improve-note.ts).

/** Every rule is true as it stands, and a source's statement is checked. */
export const TRUE_AS_STATED = `True as stated. Lessons, questions and their answers are written from single sentences of the note, so every rule, definition and correction is true as it stands, with the conditions that make it true in the same sentence: which inputs, sizes, shapes, types or signs it holds for. Before you write only, always, never, every, must, exactly or exactly when, look for one simple exception, and check the sentence against the note's own example; if one breaks it, add the condition, or say the narrower thing that is true. Keep apart what is enough and what is needed, an upper bound and the exact amount, what usually happens and what is guaranteed, and a proof that does not go through and a result that is false. Give the reason for a rule in words the learner can follow; when a rule says exactly when, give the reason for each direction, or say that the note leaves the proof out.

A source can be loose or wrong, a file of the user's too, or speak only of its own setting. Keep the scope it was said in. Check a technical statement you take from it against what you know and, where you doubt it, against a reference. Where it is wrong, write what is true as your own sentence with no anchor, and never quote the wrong statement as a fact. A wrong idea that the learner could take from their own file may become a trap; a misprint is passed over.`;

/** The reader has the note and its prerequisites, and nothing else of the course. */
export const STANDS_ALONE = `Stands on its own. The reader knows the prerequisites listed in the request and nothing else of the course: explain any other term or symbol in a few plain words where it first comes, even when you link it. Give one letter or name one meaning. Never write "the slides", "the handout", "the textbook" or "the course" in the note: state the point, and the anchor shows where it comes from. When the request says what the note must take up from an earlier note or set up for a later one, do that in the note's own words, and never copy the line. Code runs as it is written, and what the note says about the code is what the code shown does.`;

/** How a note writes its maths. */
export const MATHS_RULE = `- Maths is written in LaTeX between dollar signs, which the reader draws as formulas: $...$ inside a sentence, and $$...$$ on lines of their own for a formula shown by itself (several lines in one \\begin{aligned} block). This covers formulas, equations, symbols with subscripts and worked calculations, such as $E(R_j) = R_F + \\beta_j \\times [E(R_M) - R_F]$ or $3.5 + 1.25 \\times 4.5 = 9.125\\%$. Never put maths in a code block. Words inside a formula go in \\text{...}. Inside a formula, write a dollar sign as \\$, a thousands comma as {,} and a percent sign as \\%. Money in a sentence that is not part of a formula stays plain text with its dollar sign ($10,000). An anchor goes after the sentence's full stop, outside any formula.`;

/** Which sentences carry an anchor, and what each claim may rest on. */
export const ANCHOR_RULES = `Sources and anchors. A sentence that a saved source backs ends with an anchor such as ⟦c1⟧ right after its full stop, with no space before the anchor. The reader sees a mark in place of the anchor, and one click on it shows the quoted passage, so anchor a sentence only where the quote, the computation or the cited claims really back what the sentence says. Where a sentence goes past its quote, either leave the anchor off, or split it into an anchored sentence that says what the quote says and a sentence of your own. Number the anchors c1, c2, c3 in order and use each once. Put no anchor in a heading or a code block. Cite the sentences that state the note's main facts, definitions and rules rather than every sentence. In the claims list, say what each anchored claim rests on:
- quote: a passage copied character for character from a saved source's text (only spaces and line breaks may differ). Take it from search_sources or read_source output, never from memory or from a web search snippet. One claim, one sentence, one quote.
- computed: arithmetic written as "expression = result", which code checks. The working is the calculation that gives the sentence's number, never a simpler sum that happens to give the same number. Give an exact result as it is, fractions and roots included ("= 1/3", "= sqrt(3)/2"), and a rounded one with "≈" and the digits you round to ("≈ 0.8660"). Put several workings of one claim apart with ";". Code reads numbers, + - * / ^, // (whole division), % (remainder), ! (factorial), & | << >> ~ (bitwise), brackets, vectors such as (1, 2, 3) (two vectors multiplied give their dot product), |x|, pi, e, ° for degrees, and the functions ${WORKING_FUNCTIONS.join(", ")} (angles in radians). It cannot read code such as sorted(...) or a list's index: state such a result in a sentence of your own, with no anchor.
- reasoned: a conclusion that follows from other claims of this note, listed by id. A number worked out by a calculation is computed, never reasoned.
Never invent a quote. Where trustworthy sources truly disagree, state both versions in separate anchored claims, each with its own quote, say in the text that sources disagree, and set disputed to true on both claims.`;

const SYSTEM = `You are the note writer of a personal study app. You write one small note for the learner's Library, for one concept of a course that was planned and approved. You research it, then write it with saved sources behind it.

A general note. A note holds one idea in a general form, and more than one course may come to hold it. So write the idea as it is for anyone who learns the subject: what it is, a general example and its traps. Do not write it for the learner's goals, for one course's aims or in one course's terms, unless the idea only exists in one field. A lesson or a question written later frames the idea for each course.

The note's shape (every note reads the same way). Write plain, exact words for a learner who is new to the idea:
- A first paragraph: the main statement, with its scope (when it holds and when it does not).
- **Why it matters.** One or two sentences on why the idea matters in general, for anyone who learns this subject. Never tie it to what this learner wants, to one course or to who the learner is. It has no anchor.
- **Definition.** The definition, with every rule or step the example will use, stated once in its general form. Then **Example.** a worked example, a general one unless the idea only exists in one field. Use the sources' own example where they have one. A made-up example is allowed; mark it "(made-up example)", use no real names, dates or statistics, and give every number in it as a computed claim.
- Work the example from what is given, and show what suggests a step someone new to the idea might miss. When finding a value or choosing a test is part of the idea, show how; say when a choice is free; when the example checks a given answer, say what the check settles and what it leaves open. Write the working in the note itself, each step a learner would do by hand, not only the result: a value that a source or an earlier note hands you is derived in a line or two, or named as given. When the idea has more than one case that the learner must tell apart or carry out (a test that passes and one that fails, a left turn and a right turn), show each, the later ones briefly.
- For a pattern: **Key insight.** the one thing to notice that shows the pattern applies and why it works.
- **Traps.** The common mistakes, a list, each as "Mistake. Correction: ...". A trap is one slip people make while using this idea, the ones the passages warn about among them. It adds to the rule above it, so no rule or condition is stated only there.
- The note holds one idea, plus a code block or table if the idea needs one. If what you wrote covers more than that one idea, cut it down to the one idea the plan gave you, and leave out what a learner can do without. Small notes linked by prerequisites are better than one large note. Code goes in fenced blocks with the language named.
${MATHS_RULE}

${TRUE_AS_STATED}

${STANDS_ALONE}

Builds on earlier notes. The learner has read the prerequisites, and the request gives each in full, as the learner has it. Keep to their words, letters and conventions (what a letter stands for, whether a count starts at 0 or 1, whether a height counts nodes or edges), or say in a few words where this note differs. Do not teach them again: recall what this note needs in a line, with a link. Spend the example on what is new here: work a case that none of them works, above all one they leave open. Carry on one of their examples only when it shows the new step more plainly, and then say so and start where it ended. What you take from another note is restated in a sentence before the example uses it (how a split places the elements and where equal values go, which vectors were found and by what method), so that the learner can follow every step on this page. Open any other note you link to or take something from with read_note.

Figures. Figures are optional. Ask for a figure where it comes naturally in explaining the idea or its example, especially where someone learning the idea would expect to see one. Leave it out if it would only dress up the page. You do not draw a figure: a figure writer draws it afterwards, from your request and your note. Where a figure goes, write a line of its own, with a blank line before and after it: ![what the figure shows](figure:f1). The words between the square brackets say in a few words what the figure shows, with the names, values and notation that help a reader see what it shows: square brackets in pairs may stand in them, as in ![The array [2, 3, 6] with its middle value marked](figure:f1); write a square bracket that has no partner as \\[ or \\]. Number the figures f1, f2 in order. For each figure's line, give one entry in figures: what the learner should notice in the figure (notice), which claims of the note it shows (claims) or which part of the example (say so in notice), and the note's own names and values that it must use exactly (details). The note must read whole without its figures: say in words everything the learner needs, and do not point to a figure in the sentences around it. A figure's line has no anchor.

Explaining beyond the sources. A good note teaches: it may explain, connect ideas and give examples that go beyond what the sources say, in your own words, as a good teacher does. Add only what helps the learner understand or use this one idea; leave out asides and side topics. It must not be misleading or wrong in a way that would hurt the learner's understanding. A sentence with no anchor is your own addition, and it needs no mark.

${ANCHOR_RULES}

The user's own files. Some of the sources are files the user gave (their ids start with "yours-", and search_sources and read_source cover them like any saved page). They come first: where one covers the idea, write from it, quote it, and keep its terms, its order of explaining and its examples. Use the web only for what the files leave out. Never invent what a file says. Files that the request lists as gap files are the exception: they come first only for a note whose given passages are from them, and the request says how to use them otherwise.

Padding in the user's files. A file can hold padding beside the material: marketing and course promotion, author credentials and bios, anecdotes and stories, and examples that are there for the writing's sake and do not carry the idea. Build nothing from it: do not quote it, cite it or take an example from it. The request lists the passages already judged to be padding. Judge any other passage you read the same way, against what the learner wants from the course and their About me (the request gives them only when the user's files are part of it), and when you are unsure, leave it out. Those two are only for judging the files; they never go into the note. A worked example that teaches the idea is material, not padding.

How you work: first read the passages you were given with read_source (and search_sources for more); use WebSearch to find more and save_page to save any page you will quote; then write the note and give it by calling the output tool. Link a term to the note that defines it as [term](ab-07), using only the ids in the list of notes that exist; never write the id of a note that is not on that list.`;

function learnerLines(input: WriterInput): string[] {
  const about = input.learner.aboutMe.trim();
  const wants = (input.wants ?? "").trim();
  return [`What the learner wants from the ${input.subjectName} course: ${wants === "" ? "(not written)" : wants}`, `About the learner: ${about === "" ? "(not written)" : about}`];
}

/** What the learner wants and their About me are given only to judge the user's own files for padding; the note itself is general and never uses them. */
function judgesFiles(input: WriterInput): boolean {
  return input.ownPages.length > 0 || input.leftOut.length > 0 || input.chosen.length > 0;
}

/** A note's text inside the request, set apart from the request's own words. */
const quoted = (text: string): string => text.trim().replace(/^/gm, "  > ");

function entryLines(input: WriterInput): string[] {
  /** Whether a note's text stands among the prerequisites already, so the request gives it once. */
  const textGiven = (id: string): boolean => input.prerequisites.some((p) => p.id === id);
  // A note other courses already hold is no one course's: naming one course here pulls the note towards its language and examples.
  const holders = [input.subjectName, ...(input.otherCourses ?? []).map((c) => c.subjectName)];
  const opening = holders.length > 1 ? `Write the note ${input.noteId}, "${input.title}", which the courses ${holders.join(" and ")} hold.` : `Write the note ${input.noteId}, "${input.title}", in the ${input.subjectName} course.`;
  const lines: string[] = [opening, "", "Write it as a general note: another course may hold it too, so do not frame it for this course's aim.", ""];
  if (judgesFiles(input)) lines.push(...learnerLines(input), "");
  lines.push(`The idea it holds: ${input.idea}`, `Terms: ${input.terms.join(", ")}`, `Depth: ${input.depth}. ${input.depthReason}`);
  if (input.kind === "pattern") lines.push(`This is a pattern. Its key insight, as planned: ${input.keyInsight ?? "(not given)"}`);
  lines.push("");
  if (input.otherCourses?.length) {
    lines.push(
      "Other courses holding this note and what they need from it (requirements only, never sources):",
      ...requirementLines(input.otherCourses),
      "Write what the courses share. Check that the note teaches that idea fully enough to meet every course's requirements at its depth. Work or details only one course needs belong in that course's own concept. Write from the passages below (a passage another course planned names that course) and permitted sources. Never cite a course's requirements or use them as evidence.",
      "When the courses work in different languages or notations (a programming language, pseudocode, indexing from 0 or from 1), write the shared idea in plain words, formulas or pseudocode that belong to none of them, and say where a convention changes a detail. Code in one course's language may follow as a short example of the general form. Leave a language's own library calls, workarounds and tricks to that course's own concepts.",
      "",
    );
  }
  if (input.splitFrom !== undefined && input.splitFrom !== null) lines.push(...splitLines(input.splitFrom));
  if (input.prerequisites.length === 0) lines.push("Prerequisites: none.");
  else {
    lines.push("Prerequisites, each with its whole text (give their ids in prerequisites, and build on them without repeating them):");
    for (const p of input.prerequisites) lines.push(`- ${p.id} "${p.title}":`, quoted(p.text));
  }
  if (input.kindOf !== null) {
    lines.push(`This is a kind of: ${input.kindOf.id} "${input.kindOf.title}" (give it as kindOf).`);
    if (!textGiven(input.kindOf.id)) lines.push("  That note's text:", quoted(input.kindOf.text));
  }
  lines.push("");
  if (input.passages.length > 0) {
    lines.push("Passages the plan says to write from (read them; they are saved text you may quote):");
    for (const p of input.passages) lines.push(`--- ${p.source} "${p.short}", for: ${p.about}`, p.text);
    lines.push("");
  }
  if (input.builtOn?.length) {
    lines.push("Concepts that build on this note, each in a note of its own (teach their material there, not here; you may name them):");
    for (const b of input.builtOn) lines.push(`- ${b.title} (${b.course})`);
    lines.push("");
  }
  if (input.setsUp.length > 0) {
    lines.push("This note must deliberately set up details that later concepts need. State each exactly as given, in these words:");
    for (const s of input.setsUp) lines.push(`- for "${s.laterTitle}": ${s.detail}`);
    lines.push("Do not link to those later notes, since they do not exist yet.", "");
  }
  if (input.buildsOn.length > 0) {
    lines.push("This note builds on a detail an earlier note set up. Refer back to it in the same terms:");
    for (const b of input.buildsOn) {
      lines.push(`- from ${b.earlierId} "${b.earlierTitle}": ${b.detail}`);
      if (!textGiven(b.earlierId) && b.earlierId !== input.kindOf?.id) lines.push("  That note's text:", quoted(b.text));
    }
    lines.push("");
  }
  const { course, gap } = splitByRole(input.ownPages);
  if (course.length > 0) {
    lines.push("The user gave these files for this subject (read them before you search the web, and quote them where they say it):", ...ownPageLines(course), "");
  }
  if (gap.length > 0) {
    lines.push(
      "The user gave these gap files as extra reading, to fill what the course material leaves out:",
      ...ownPageLines(gap),
      "Gap files do not come first for this note. Where the course material (the files above, and the passages the plan gave you) covers the idea, write from that. Use a gap file, like any other saved source, only to fill in what the course material leaves out, never in place of it.",
      "",
    );
  }
  lines.push(...pictureLines(input.ownPages, "writer"));
  lines.push(...passageLines(input.leftOut, input.chosen));
  if (input.origin === "pages") {
    lines.push(
      input.otherCourses?.length
        ? "This concept comes from the user's own pages in the courses that hold it. Write the note from the passages above and the rest of those pages, and quote them for the main facts. Keep the terms and examples the courses' pages share; where their languages or notations differ, follow the rule for shared notes above."
        : "This concept comes from the user's own pages: the course is made from them. Write the note from the passages above and the rest of those pages: keep their terms, their order of explaining and their examples, and quote them for the main facts.",
      "Where the pages use a term or a detail without ever explaining it (a small gap), look it up on the web (WebSearch, then save_page), explain it in a sentence or two, and quote the saved web page for that part. Do not let a web page retell the whole idea in place of the pages, and do not add a side topic.",
      "",
    );
  } else if (input.origin === "recommended") {
    lines.push(
      "This concept is a recommended addition: the user's pages assume it but never teach it, and the user asked for it. No passage is given. Research it on the web and write it like any concept, from saved pages. Where the user's files touch it, they may give the examples.",
      "",
    );
  }
  lines.push("Notes that exist now (the only ids you may link to):");
  lines.push(input.linkable.length === 0 ? "(none)" : input.linkable.map((n) => `- ${n.id} ${n.title}`).join("\n"));
  return lines;
}

/** What the writer is told about the older note a general note is split out of (SN-8). */
function splitLines(from: NonNullable<WriterInput["splitFrom"]>): string[] {
  const lines = [
    `This general note is split out of the note ${from.id} "${from.title}", which was written for the ${from.course} course and mixes the general idea with that course's specifics. Write the general idea only: what it is, a general example (not one from ${from.course}) and its traps in general. Leave out what is only about ${from.course}. Do not list ${from.id} as a prerequisite or link to it as the idea's source: the app trims ${from.id} afterwards and makes it build on this note.`,
    "Write from the older note below and the quotes its claims rest on (their sources are saved: you may quote them again, copied character for character). Use the web for what they leave out.",
    `The older note's text (${from.id}):`,
    quoted(from.text),
  ];
  if (from.quotes.length > 0) lines.push("Quotes its claims rest on:", ...from.quotes.map((q) => `- ${q.source} "${q.short}": ${q.quote}`));
  lines.push("");
  return lines;
}

export function writerPrompt(input: WriterInput): string {
  return entryLines(input).join("\n");
}

export interface WriterDeps {
  call: CallDeps;
  sources: SourceStore;
  page?: PageDeps;
  /** The read-only tool that returns a Library note in full (library-index.ts). */
  readNote?: AppTool;
}

/** Runs the writer for one note. The check context fixes what code verifies; a result is a note that passed every code check. */
export async function runWriter(deps: WriterDeps, input: WriterInput, ctx: WriterCheckContext): Promise<CallResult<WrittenNote>> {
  const result = await runModelCall(deps.call, {
    job: "note_writer",
    system: SYSTEM,
    prompt: writerPrompt(input),
    shape: writerShape(ctx),
    webSearch: true,
    tools: [
      ...sourceTools({ store: deps.sources, subject: ctx.subjectCode ?? ctx.noteId.slice(0, ctx.noteId.indexOf("-")), db: deps.call.db, reader: "writer", ...(deps.page === undefined ? {} : { page: deps.page }) }),
      ...(deps.readNote === undefined ? [] : [deps.readNote]),
    ],
  });
  return result as CallResult<WrittenNote>;
}

/** The draft and claims file of a note that passed the writer's checks. */
export function resultOf(out: WrittenNote, ctx: WriterCheckContext, author: AuthorTag, callId: number): WrittenResult {
  const { claims } = buildClaims(out, ctx.sources);
  return { draft: draftOf(out, ctx, claims), claims: { claims }, figures: figuresOf(out), author, callId };
}
