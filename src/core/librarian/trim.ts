// Move C, the second call (SN-8): after the general note is written, the older note it was split from is trimmed
// to what the general note does not say, and gains the general note as a prerequisite. It is one more call of the
// note writer's job (the same model and settings), and its note has the note writer's shape, so the same code checks
// hold: every claim's source was saved, every anchor has a claim, the planned prerequisites (the general note among
// them) are in the note, and the front matter reads back. Git keeps the old text, so the trim can be undone. Beside the
// note, the trim says where each Practice skill on the older note goes (the user, 2026-12-20): to the general note, staying
// on the trimmed note, or joined to the same skill already on the general note.
import { copyKey } from "../../shared/locate-quote.ts";
import * as z from "zod/v4";
import { runModelCall, type CallResult } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import { sourceTools } from "../sources/tools.ts";
import type { SourceStore } from "../sources/store.ts";
import type { PageDeps } from "../sources/page.ts";
import type { CallDeps } from "../calls/call.ts";
import type { ClaimsFile } from "../../shared/claims.ts";
import type { FiguresFile, NoteFigure } from "../../shared/figures.ts";
import type { Note } from "../../shared/notes.ts";
import type { SplitSkills } from "../practice/split.ts";
import { withoutAnchors } from "./library-index.ts";
import { requirementLines, writtenNoteSchema, writerProblems, type CourseRequirement, type WriterCheckContext } from "./writer.ts";

export interface TrimInput {
  /** The older note, as it is now, and its claims file. */
  older: Note;
  olderClaims: ClaimsFile | null;
  /** The older note's figures file: each figure's request, and its drawing once drawn. */
  olderFigures: FiguresFile | null;
  /** The general note the app has just written. */
  general: Note;
  /** Every course still holding the older note. */
  courses: readonly CourseRequirement[];
  skills: SplitSkills;
}

const skillId = z.number().int().positive();
const trimmedNoteSchema = writtenNoteSchema.extend({
  skills: z.array(z.discriminatedUnion("action", [
    z.strictObject({ id: skillId, action: z.enum(["move", "stay"]) }),
    z.strictObject({ id: skillId, action: z.literal("join"), generalId: skillId }),
  ])).optional().describe("One decision per older skill id. Only join takes a generalId, the matching skill on the general note."),
});
type TrimmedNote = z.infer<typeof trimmedNoteSchema>;

function skillProblems(input: SplitSkills, decisions: TrimmedNote["skills"]): string[] {
  const missing = new Set(input.older.map((s) => s.id));
  const problems: string[] = [];
  for (const d of decisions ?? []) {
    if (!missing.delete(d.id)) problems.push(`Skill ${d.id} is repeated or is not on the older note.`);
    if (d.action === "join" && !input.general.some((s) => s.id === d.generalId)) {
      problems.push(`Skill ${d.id} can only join a skill on the general note. Skill ${d.generalId} is not there.`);
    }
  }
  for (const id of missing) problems.push(`Give a decision for skill ${id} on the older note.`);
  return problems;
}

const SYSTEM = `You are the note writer of a personal study app. A note in the learner's Library was written for one course and mixes the general idea with that course's own specifics. The app has just written a general note on the idea. Your job is to trim the older note: it keeps only what the general note does not say, so that the two notes read as one idea in two parts, with no overlap.

What to keep and what to cut:
- Cut only what the general note actually says, such as the general definition, example, traps and reasons the idea matters.
- Check every course holding the older note. Together the two notes must still cover what each needs at its depth. Keep all the older note's remaining facts, methods, examples, traps and details, even those needed by just one of its courses. The course requirements are context only and cannot supply facts or sources. Keep the older note's id, title and place in each course.
- The trimmed note builds on the general note. Start it with a statement of the more specific idea and list the general note in prerequisites. Link to the general note once, as [term](id), using the id you are given.
- Keep the note's shape (a first paragraph, **Why it matters.**, **Definition.**, **Example.**, **Traps.**), each part now holding only what is specific. A part with nothing specific to say is one plain sentence that points to the general note.

Claims. Every anchored sentence of the older note rests on a claim, listed in the request. Keep a claim (with the same basis, copied exactly) for each anchored sentence you keep. Number the anchors c1, c2, c3 in order again, and give every anchor a claim and every claim an anchor. Do not invent a quote, and do not add a claim that rests on a source the older note did not cite, unless you read it with search_sources or read_source first. A sentence you write yourself has no anchor.

Figures. The older note's figures are listed in the request. Keep a figure's line where the part it shows stays, with its entry in figures copied exactly (its notice and details as they are, its claims renumbered to the new anchors), so its drawing is kept. Take out a figure's line and its entry where the part it shows is cut. Ask for no new figure.

Keep every prerequisite and link the older note has, and add the general note to prerequisites. Give the finished note by calling the output tool.`;

/** The lines that show the trim the older note's figures, with what each entry holds; none when the note has no figure. */
function figureLines(file: FiguresFile | null): string[] {
  const figures = file?.figures ?? [];
  if (figures.length === 0) return [];
  return [
    "The figures of the older note (their lines are in its text above):",
    ...figures.map((f) => `- ${f.id}: notice: ${JSON.stringify(f.notice)}; details: ${JSON.stringify(f.details)}; claims: ${f.claims.length === 0 ? "none" : f.claims.join(", ")}`),
    "",
  ];
}

/**
 * The trimmed note's figures file, from the figures its answer kept: a figure whose request is unchanged (the same words, notice
 * and details) keeps its drawing and what the learner asked of it, with the claims the trim gave it; a changed or new one is a
 * new request, which is drawn afresh. A figure the trim took out is gone from the file. Undefined when the note had no figure
 * and has none, so the write leaves the figures as they are.
 */
export function trimmedFigures(before: FiguresFile | null, after: FiguresFile | null): FiguresFile | undefined {
  const old = before?.figures ?? [];
  const kept = (after?.figures ?? []).map((f): NoteFigure => {
    const was = old.find((o) => o.id === f.id);
    if (was === undefined || copyKey(was.shows) !== copyKey(f.shows) || copyKey(was.notice) !== copyKey(f.notice) || copyKey(was.details) !== copyKey(f.details)) return f;
    return { ...was, shows: f.shows, notice: f.notice, details: f.details, claims: f.claims };
  });
  return old.length === 0 && kept.length === 0 ? undefined : { figures: kept };
}

/** The claim lines the trim is shown: each claim's id and what it rests on. */
export function claimLines(claims: ClaimsFile | null): string[] {
  if (claims === null) return ["(The note has no claims file.)"];
  return claims.claims.map((c) => {
    const b = c.basis;
    if (b.kind === "quote") return `- ${c.id}: quote from ${b.source}${b.page === undefined ? "" : ` page ${b.page}`}: ${b.quote}${c.status === "disputed" ? " (disputed)" : ""}`;
    if (b.kind === "computed") return `- ${c.id}: computed: ${b.detail}`;
    return `- ${c.id}: reasoned from ${b.from.join(", ")}`;
  });
}

/** The skills the trim places, and how to place them; nothing when the older note has no Practice skill. */
function skillLines(skills: SplitSkills): string[] {
  if (skills.older.length === 0) return [];
  return [
    "Practice skills on the older note (id, task and courses):",
    ...skills.older.map((s) => `- ${s.id}: ${s.task ?? "(task not planned yet)"} — ${s.courses.join(", ") || "no courses"}`),
    "Practice skills on the general note (id and task):",
    ...(skills.general.length === 0 ? ["- none"] : skills.general.map((s) => `- ${s.id}: ${s.task ?? "(task not planned yet)"}`)),
    "",
    "In skills, give each older skill's id exactly once.",
    'Choose action "move" if its task is about what the general note teaches, or "stay" if it needs details the trimmed note keeps, such as a language or a method specific to a course. Choose "stay" for a task not planned yet.',
    'For a move that matches the same work on the general note, choose "join" instead and give its generalId. Different wording can mean the same work. Different tasks on the same idea are separate skills.',
    "",
  ];
}

export function trimPrompt(input: TrimInput): string {
  const { older, general } = input;
  const lines = [
    `Trim the note ${older.id}, "${older.title}", written for the ${older.subject} course.`,
    "",
    "Courses holding the older note and what they need from it:",
    ...requirementLines(input.courses),
    "",
    `The general note the app has just written, ${general.id} "${general.title}" (the older note must build on it; do not repeat what it says):`,
    withoutAnchors(general.body).trim().replace(/^/gm, "  > "),
    "",
    `The older note ${older.id} as it is now:`,
    `Terms: ${older.terms.join(", ")}`,
    `Study first: ${older.prerequisites.length === 0 ? "none" : older.prerequisites.join(", ")}`,
    `A kind of: ${older.kindOf ?? "none"}`,
    older.body.trim().replace(/^/gm, "  > "),
    "",
    "The claims its anchors rest on:",
    ...claimLines(input.olderClaims),
    "",
    ...figureLines(input.olderFigures),
    ...skillLines(input.skills),
    `Give the trimmed note by calling the output tool. Its prerequisites must include ${general.id}.`,
  ];
  return lines.join("\n");
}

/** The code checks of a trimmed note: the note writer's own, with the general note as a planned prerequisite. */
export function trimContext(input: TrimInput, base: Pick<WriterCheckContext, "notes" | "sources" | "subjectCodes" | "mayCite"> & { subjectCode: string }): WriterCheckContext {
  return {
    ...base,
    noteId: input.older.id,
    plannedPrerequisites: [...new Set([...input.older.prerequisites, input.general.id])],
    subjectName: input.older.subject,
    title: input.older.title,
  };
}

export interface TrimDeps {
  call: CallDeps;
  sources: SourceStore;
  page?: PageDeps;
}

/** Check the note and the skill decisions together so the writer can correct both in the same call. */
export async function runTrim(deps: TrimDeps, input: TrimInput, ctx: WriterCheckContext): Promise<CallResult<TrimmedNote>> {
  const result = await runModelCall(deps.call, {
    job: "note_writer",
    system: SYSTEM,
    prompt: trimPrompt(input),
    shape: defineShape({
      name: "give_trimmed_note",
      description: "Give the trimmed note, its claims and the placement of its Practice skills.",
      schema: trimmedNoteSchema,
      extraChecks: (out) => [...writerProblems(out, ctx), ...skillProblems(input.skills, out.skills)],
    }),
    tools: sourceTools({ store: deps.sources, subject: ctx.subjectCode ?? ctx.noteId.slice(0, ctx.noteId.indexOf("-")), db: deps.call.db, reader: "writer", ...(deps.page === undefined ? {} : { page: deps.page }) }),
  });
  return result as CallResult<TrimmedNote>;
}
