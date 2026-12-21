// Reading one of a course's files into bank problems (PD-13, PD-14): one call of the job "problem_reader" for each file, so ten
// past exams make ten small calls and not one large one. The call is given the file's saved text (a scan was already written out by
// the PDF reader when the file was taken in) with its page marks, and answers with every problem: its words exactly as the file has them,
// its solution when the file holds one, the skills it uses, a difficulty guess, and whether it needs a figure. Code checks that each
// statement and each solution is in the file word for word (allowing for typography), works out the page itself, and the
// caller keeps a picture of the page for a problem that needs a figure.
//
// A long file (a book with exercises) is read in parts, one call for each (partsOf), so no call is asked to copy out a whole book.
//
// Solutions and their problems may come in two files, in either order. A file of solutions read after its problems gives the
// solutions of problems already in the bank. One read before its problems (an answer key given before its exam) gives solutions
// with no problem yet: the caller keeps them, the request for each later file lists them, and the call that reads their problems
// says which problem each answers. A match the model is not sure of is not made: the user is asked.
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import type { LearnerSubject } from "../learner.ts";
import { PAGE_BREAK, pageAt } from "../sources/pdf.ts";
import { cleanText, copyKey, locateQuote, quoteLookup } from "../../shared/locate-quote.ts";
import type { FileRef } from "../../shared/practice.ts";
import type { FileProblem, KeptSolution } from "./files-store.ts";
import { whereInFile } from "./files-store.ts";
import type { BankRow, CourseConcept } from "./store.ts";

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// No list has a largest size and no field a longest length: how many problems a file gives, and how long each is, are the file's own (the
// user, 2026-11-27: no limit on what the user gets; PD-16).
const problemSchema = z.object({
  key: z.string().regex(KEY, "a key is lowercase words joined by dashes, such as exam-2-q4").describe("A short name for the problem, such as exam-2-q4. Lowercase words joined by dashes."),
  label: prose.nullable().describe("The problem's own number or name in the file, such as 'Question 4(b)' or 'Exercise 7'; null when it has none."),
  title: prose.min(2).describe("A short title for lists, such as 'Balancing a combustion equation'."),
  statement: prose.min(1).describe("The problem exactly as the file words it: every word, number and symbol, with consecutive parts (a), (b) together. Copy it; never reword, shorten or correct it. Do not copy the '=== Page N ===' lines."),
  solution: prose.nullable().describe("The file's own solution for this problem (an answer, a worked solution or a marking scheme entry), copied exactly as the file words it. null when the file has none. Never write a solution yourself."),
  summary: prose.min(8).describe("What it asks, in one plain line."),
  skills: z.array(z.string()).describe("The keys of the course's concepts it uses, every one needed to find its answer. Empty when no concept fits."),
  difficulty: z.number().int().min(1).max(5).describe("Your guess at its difficulty, from 1 (easiest) to 5 (hardest)."),
  needsFigure: z.boolean().describe("True when the problem cannot be done without a picture the text does not give in full: a graph, a diagram, a drawn table or a figure."),
  figurePage: z.number().int().nullable().describe("For a PDF, when needsFigure is true: the page that shows the figure (usually the problem's own page). Otherwise null."),
});

export const fileReadSchema = z.object({
  summary: prose.min(8).describe("What the file is, in one plain line to the learner, as 'your': for example 'Your 2024 chemistry exam, with its marking scheme'."),
  problems: z.array(problemSchema).describe("Every problem the file holds, in the order the file has them. A question with consecutive parts is one problem. Empty when the file holds no problem."),
  solutions: z
    .array(
      z.object({
        problem: z.string().describe("The key of a problem that is already in the bank and has no solution yet."),
        solution: prose.min(1).describe("Its solution, copied exactly as this file words it."),
        sure: z.boolean().optional().describe("False when the solution only may answer that problem: its number fits but its content does not clearly, or the other way round. The learner is then asked. True, or left out, when it clearly answers it."),
      }),
    )
    .describe("For a file of solutions: the solution of each earlier problem it answers. Empty otherwise."),
  keptSolutions: z
    .array(
      z.object({
        label: prose.describe("The solution's own number or name in the file, such as 'Question 3(b)'; empty when it has none."),
        about: prose.min(4).describe("What the problem it answers seems to ask, in one plain line, judged from the solution."),
        solution: prose.min(1).describe("The solution, copied exactly as this file words it."),
      }),
    )
    .optional()
    .describe("For a file of solutions whose problems are neither in this file nor in the bank yet (an answer key given before its exam): each such solution. The app keeps them and matches them when their problems come. Empty otherwise."),
  keptMatches: z
    .array(
      z.object({
        kept: z.number().int().describe("The number of a kept solution, as the request lists it."),
        problem: z.string().describe("The key of the problem of this file that it answers."),
        sure: z.boolean().describe("True when the kept solution clearly answers this problem: its number and its content both fit. False when it only may; the learner is then asked."),
      }),
    )
    .optional()
    .describe("When the request lists solutions kept from earlier files: each kept solution that answers a problem of this file. Empty when none does."),
});

export type FileReadAnswer = z.infer<typeof fileReadSchema>;

/** What the checks need to know about the file and the course. */
export interface FileReadContext {
  /** The text the statements and solutions must be in: the file's saved text, or the part of it this call reads. */
  text: string;
  /** A part may stop immediately before the list its last sentence introduces. */
  listFollows?: boolean;
  /** The number of pages of a PDF; null for any other file. */
  pageCount: number | null;
  /** The keys of the course's concepts. */
  conceptKeys: ReadonlySet<string>;
  /** The keys of the bank problems that have no solution yet, which this file's solutions may answer. */
  unsolvedKeys: ReadonlySet<string>;
  /** The numbers of the kept solutions the request lists. */
  keptIds: ReadonlySet<number>;
}

/** A complete run of words. Even across a page break, no intervening line can be skipped. */
export function inFile(text: string, copy: string): boolean {
  return locateQuote(text, copy, "words") !== null;
}

const listStart = /^[\s\p{Cf}]*[\u0088\uF0B7\uF111•][\s\p{Cf}]*(?=\S)/u;

// A lead-in alone can pass a substring check when the options start with a PDF bullet.
// Avoid treating separate bulleted questions or a solution as missing options.
function stopsAtBullet(ctx: FileReadContext, start: number, end: number, answer: FileReadAnswer): boolean {
  const { text } = ctx;
  const tail = text.slice(end);
  if (ctx.listFollows && tail.trim() === "") return true;
  const next = listStart.exec(tail);
  if (next === null) return false;
  const line = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
  if (/^[ \t]*[\u0088\uF0B7\uF111•]\s*$/u.test(line)) return false;
  const rest = copyKey(tail.slice(next[0].length));
  const follows = (copy: string | null) => copy !== null && rest.startsWith(copyKey(copy));
  return !answer.problems.some((p) => follows(p.statement) || follows(p.solution))
    && !answer.solutions.some((s) => follows(s.solution))
    && !answer.keptSolutions?.some((s) => follows(s.solution));
}

/** Everything wrong with a reading answer, one plain sentence each; none when it passes. */
export function fileReadProblems(answer: FileReadAnswer, ctx: FileReadContext): string[] {
  const problems: string[] = [];
  const keys = new Set<string>();
  const statements = new Set<string>();
  const lookup = quoteLookup(ctx.text, "words");
  const find = (copy: string) => lookup(copy).next().value;
  answer.problems.forEach((p, i) => {
    const at = `problems.${i} (${p.key})`;
    if (keys.has(p.key)) problems.push(`${at}: the key is used for two problems.`);
    keys.add(p.key);
    const match = find(p.statement);
    if (p.statement.trim().length < 10) problems.push(`${at}: the statement is too short to be a whole problem.`);
    else if (match === undefined) problems.push(`${at}: the statement is not word for word in the text you were given. Copy the problem exactly as the file words it, without the '=== Page N ===' lines, and without rewording, shortening or fixing anything. Include every bullet and option. Only leave a problem for the next request if the file is being read in parts and this part ends mid-problem.`);
    else if (stopsAtBullet(ctx, match.start, match.end, answer)) problems.push(`${at}: the statement stops just before a bullet. Include every bullet and option belonging to this problem. If the list is in the next part, leave the whole problem for that part.`);
    const same = copyKey(p.statement);
    if (statements.has(same)) problems.push(`${at}: its statement is the same as another problem's.`);
    statements.add(same);
    if (p.solution !== null && find(p.solution) === undefined) problems.push(`${at}: the solution is not word for word in the file. Copy the file's own solution exactly, or give null when the file has none. Never write one yourself.`);
    for (const k of p.skills) if (!ctx.conceptKeys.has(k)) problems.push(`${at}: the skill "${k}" is not a concept of this course.`);
    if (ctx.pageCount === null) {
      if (p.figurePage !== null) problems.push(`${at}: the file has no pages, so figurePage must be null.`);
    } else if (p.figurePage !== null && (p.figurePage < 1 || p.figurePage > ctx.pageCount)) problems.push(`${at}: figurePage ${p.figurePage} is outside the file, which has pages 1 to ${ctx.pageCount}.`);
    if (!p.needsFigure && p.figurePage !== null) problems.push(`${at}: figurePage is set but needsFigure is false.`);
  });
  const answered = new Set<string>();
  answer.solutions.forEach((s, i) => {
    const at = `solutions.${i} (${s.problem})`;
    if (!ctx.unsolvedKeys.has(s.problem)) problems.push(`${at}: "${s.problem}" is not a problem of the bank that is waiting for a solution.`);
    if (answered.has(s.problem)) problems.push(`${at}: the problem has two solutions.`);
    answered.add(s.problem);
    if (find(s.solution) === undefined) problems.push(`${at}: the solution is not word for word in the file. Copy it exactly as the file words it.`);
  });
  (answer.keptSolutions ?? []).forEach((s, i) => {
    if (find(s.solution) === undefined) problems.push(`keptSolutions.${i}: the solution is not word for word in the file. Copy it exactly as the file words it.`);
  });
  const matched = new Set<number>();
  (answer.keptMatches ?? []).forEach((m, i) => {
    const at = `keptMatches.${i}`;
    if (!ctx.keptIds.has(m.kept)) problems.push(`${at}: there is no kept solution number ${m.kept} in the request.`);
    if (!keys.has(m.problem)) problems.push(`${at}: "${m.problem}" is not the key of a problem you gave for this file.`);
    if (matched.has(m.kept)) problems.push(`${at}: kept solution ${m.kept} is matched to two problems.`);
    matched.add(m.kept);
  });
  return problems;
}

/** The output shape for reading one file. */
export function fileReadShape(ctx: FileReadContext) {
  return defineShape({
    name: "give_file_problems",
    description: "Give every problem the file holds, word for word, with its solution when the file has one, and the solutions of earlier problems the file answers.",
    schema: fileReadSchema,
    extraChecks: (answer) => fileReadProblems(answer, ctx),
  });
}

/** A one-page PDF has no page break. Its original format still tells us there is a page to keep. */
export function pagesOfText(text: string, pdf = false): string[] | null {
  if (!pdf && !text.includes(PAGE_BREAK)) return null;
  return text.split(PAGE_BREAK).map((p) => p.trim());
}

// ---- A long file, in parts ---------------------------------------------------------------------------

/**
 * About how many characters of a file one call reads. A file no longer than this is read whole, in one call; a longer one in parts.
 * It is the size of a piece of work, not a limit: every part is read. No file has been read by a real model yet, so the number is
 * not measured: about 25 pages of dense text, short enough that a call can copy out every problem of it in one answer.
 */
export const PART_CHARS = 60_000;
/** How much of a part's end the next part starts with (for a file with no pages), so a problem cut off at a part's end is whole in the next. */
const PART_OVERLAP = 6_000;

/** One part of a file's text: where it starts and ends in the text, and for a PDF the pages it holds. */
export interface FilePart {
  from: number;
  to: number;
  pages: { from: number; to: number } | null;
}

/**
 * The parts a file is read in: one part for a file of ordinary length. A PDF is cut between pages, and each part starts with the
 * last page of the part before it; any other file is cut at a paragraph's end, and each part starts a little before the end of the
 * part before it. So a problem that a cut goes through is whole in the next part.
 */
export function partsOf(text: string): FilePart[] {
  const whole: FilePart = { from: 0, to: text.length, pages: null };
  if (text.length <= PART_CHARS) return [whole];
  if (text.includes(PAGE_BREAK)) {
    // Where each page starts in the text.
    const starts: number[] = [0];
    for (let at = text.indexOf(PAGE_BREAK); at >= 0; at = text.indexOf(PAGE_BREAK, at + PAGE_BREAK.length)) starts.push(at + PAGE_BREAK.length);
    const endOf = (page: number): number => (page + 1 < starts.length ? (starts[page + 1] as number) - PAGE_BREAK.length : text.length);
    const parts: FilePart[] = [];
    let first = 0;
    while (first < starts.length) {
      let last = first;
      while (last + 1 < starts.length && endOf(last + 1) - (starts[first] as number) <= PART_CHARS) last += 1;
      parts.push({ from: starts[first] as number, to: endOf(last), pages: { from: first + 1, to: last + 1 } });
      if (last + 1 >= starts.length) break;
      // The next part starts with this part's last page; a part of one page moves on, so the parts always end.
      first = last > first ? last : last + 1;
    }
    return parts;
  }
  const parts: FilePart[] = [];
  let from = 0;
  while (from < text.length) {
    let to = Math.min(text.length, from + PART_CHARS);
    if (to < text.length) {
      const breakAt = text.lastIndexOf("\n\n", to);
      if (breakAt > from + PART_CHARS / 2) to = breakAt;
    }
    parts.push({ from, to, pages: null });
    if (to >= text.length) break;
    from = to - PART_OVERLAP;
  }
  return parts;
}

export interface ReadProblem extends FileProblem {
  /** The page whose picture is kept for a problem that needs a figure; null when none is to be kept (not a PDF, or no figure). */
  figurePage: number | null;
}

/** The answer's problems as the bank keeps them: the page of each is worked out here from where its words are in the whole file. */
export function problemsOf(answer: FileReadAnswer, text: string, pdf = false, part?: FilePart): ReadProblem[] {
  const lookup = quoteLookup(part === undefined ? text : text.slice(part.from, part.to), "words");
  return answer.problems.map((p) => {
    const at = lookup(p.statement).next().value;
    const page = at === undefined ? null : pageAt(text, (part?.from ?? 0) + at.start) ?? (pdf ? 1 : null);
    const ref: FileRef = { page, label: p.label?.trim() === "" ? null : (p.label?.trim() ?? null) };
    return {
      key: p.key,
      title: p.title.trim(),
      summary: p.summary.trim(),
      statement: p.statement.trim(),
      solution: p.solution === null ? null : p.solution.trim(),
      skills: p.skills,
      difficulty: p.difficulty,
      needsFigure: p.needsFigure,
      ref,
      figurePage: p.needsFigure && page !== null ? (p.figurePage ?? page) : null,
    };
  });
}

// ---- The call ----------------------------------------------------------------------------------------

export const FILE_SYSTEM = `You read one file of a learner's course for a personal study app, and list the problems in it. The learner studies a course of concepts and practises its skills on problems; the file is their own material: a problem set, homework, a worksheet, a past exam or textbook exercises, with or without solutions. The app puts each problem you list into a problem bank, and later serves it to the learner as it is, or uses it as a model for new problems.

What you do:
1. List every problem the file holds, in the order the file has them. Keep consecutive parts together. When answers separate the parts, give each part as its own problem. Skip instructions, examples that are already solved in the text, and anything that is not a problem to work. There is no limit on how many problems a file gives.
2. Give each problem's statement exactly as the file words it: every word, number and symbol, copied and never reworded, shortened, corrected or translated. Include every bullet and option, even when a list mark is missing or odd. Code checks that each statement is in the file word for word, and refuses the answer when one is not. A figure that the text gives only as words in square brackets stays as the file has it.
3. Give a problem's solution only when the file holds one for it (an answer at the back, a worked solution, a marking scheme), copied exactly as the file words it. When the file has none, give null. Never write a solution yourself: the app writes its own reference later and marks it as its own.
4. A file that holds only solutions gives no new problems. Where a solution answers a problem that is already in the bank, list it by that problem's key under "solutions"; do the same for a solution you find in this file for a problem that is already in the bank. Say sure: false when the solution only may answer that problem, and the learner is asked. Where a solution answers a problem that is neither in this file nor in the bank (an answer key given before its exam), list it under "keptSolutions": the app keeps it until the problem comes.
5. The request may list solutions kept from earlier files. For each kept solution that answers a problem of this file, say so under "keptMatches", with sure: true only when its number and its content both fit the problem. Leave out a kept solution that answers nothing here.
6. For each problem name the concepts of the course it uses (by key; none when no concept fits), including every concept needed to find its answer even when the problem does not name the method, your guess at its difficulty from 1 to 5, and whether it needs a figure: a graph, a diagram, a drawn table or a picture the text does not give in full. For a PDF give the page that shows the figure.
7. Write the file's summary and each problem's title and one-line summary in plain everyday words.

The text you are given is what the app could read of the file. A PDF's text has "=== Page N ===" lines that the app added to show where each page starts; they are not part of the file's words, so never copy them into a statement or a solution.

A long file is read in parts, one request for each. A request for a part says so. Give only the problems that are whole in that part. A problem cut off at the part's end is left out: the next part starts a little earlier and holds it whole. A problem an earlier part already gave is listed in the request: do not give it again.`;

export interface FileReadInput {
  subject: LearnerSubject;
  /** The course's concepts, every depth, in teaching order. */
  concepts: readonly CourseConcept[];
  file: { name: string; title: string; text: string; pdf?: boolean };
  /** The bank problems that have no solution yet. */
  unsolved: readonly BankRow[];
  /** The solutions kept from earlier files, whose problems this file may hold. */
  kept?: readonly (KeptSolution & { fileName: string })[];
  /** For a long file: which part this call reads, of how many, and the titles of the problems the earlier parts gave. */
  part?: { at: number; of: number; part: FilePart; found: readonly string[] };
}

/** How much of a kept solution the request shows: enough to tell which problem it answers. */
const KEPT_SHOWN = 400;

/** The prompt for one file, or for one part of a long file. */
export function fileReadPrompt(input: FileReadInput): string {
  const { subject, concepts, file, unsolved, part } = input;
  const kept = input.kept ?? [];
  const pages = pagesOfText(file.text, file.pdf);
  const lines: string[] = [];
  lines.push(`Read the learner's file "${file.name}" (titled "${file.title}") for ${subject.name} (subject code ${subject.code}).`);
  lines.push(pages === null ? "It is not a PDF, so it has no pages: leave figurePage null." : `It is a PDF of ${pages.length} page${pages.length === 1 ? "" : "s"}.`);
  if (part !== undefined) {
    const where = part.part.pages === null ? "" : `, pages ${part.part.pages.from} to ${part.part.pages.to}`;
    lines.push(`It is a long file, read in parts. This request is part ${part.at} of ${part.of}${where}. Give only the problems that are whole in this part.`);
  }
  lines.push("", "The course's concepts (use their keys in a problem's skills):");
  let last = "";
  for (const c of concepts) {
    if (c.section !== last) {
      lines.push(`Section: ${c.section}`);
      last = c.section;
    }
    lines.push(`- ${c.key}: ${c.title} [${c.depth}] ${c.entry.idea}`);
  }
  lines.push("", "Problems already in the bank that have no solution yet (this file may hold their solutions):");
  lines.push(unsolved.length === 0 ? "(None.)" : unsolved.map((b) => `- ${b.key}: ${b.title} (${whereInFile(b.fileRef) || "no place"}). ${b.summary}`).join("\n"));
  if (kept.length > 0) {
    lines.push("", "Solutions kept from earlier files, whose problems were not in the bank (this file may hold their problems):");
    for (const k of kept) lines.push(`- Kept solution ${k.id}, from "${k.fileName}"${k.label === "" ? "" : `, ${k.label}`}. It seems to answer: ${k.about} It starts: ${k.solution.slice(0, KEPT_SHOWN).replace(/\s+/g, " ")}`);
  }
  if (part !== undefined && part.found.length > 0) lines.push("", "Problems of this file that earlier parts already gave (do not give them again):", ...part.found.map((t) => `- ${t}`));
  lines.push("", part === undefined ? "THE FILE'S TEXT" : `THE TEXT OF PART ${part.at}`);
  const text = part === undefined ? file.text : file.text.slice(part.part.from, part.part.to);
  const shown = pagesOfText(text, file.pdf);
  if (shown === null) lines.push(text.trim());
  else shown.forEach((page, i) => lines.push(`=== Page ${(part?.part.pages?.from ?? 1) + i} ===`, page, ""));
  lines.push("", "Give the problems by calling the output tool.");
  return cleanText(lines.join("\n"));
}

export interface FileReadDeps {
  call: CallDeps;
}

/** Runs the call for one file, or for one part of a long file. A failed call comes back as it is; the caller shows it with a button that reads the file again, and never starts it again by itself. */
export async function runFileRead(deps: FileReadDeps, input: FileReadInput): Promise<CallResult<FileReadAnswer>> {
  const pages = pagesOfText(input.file.text, input.file.pdf);
  const result = await runModelCall(deps.call, {
    job: "problem_reader",
    system: FILE_SYSTEM,
    prompt: fileReadPrompt(input),
    shape: fileReadShape({
      text: input.part === undefined ? input.file.text : input.file.text.slice(input.part.part.from, input.part.part.to),
      listFollows: input.part !== undefined && listStart.test(input.file.text.slice(input.part.part.to)),
      pageCount: pages === null ? null : pages.length,
      conceptKeys: new Set(input.concepts.map((c) => c.key)),
      unsolvedKeys: new Set(input.unsolved.map((b) => b.key)),
      keptIds: new Set((input.kept ?? []).map((k) => k.id)),
    }),
  });
  return result as CallResult<FileReadAnswer>;
}
