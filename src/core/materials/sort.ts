// Sorting a course's files (milestone 5b, step 4): a model says what each file is, in free words, and what the app may use it for
// (the uses are in src/shared/materials.ts). The app proposes; the user corrects any file on the course's Materials page.
//
// It is a call of its own, made before anything is planned from the files, so the user sees what each is used for first (the user,
// 2026-12-23; courses/FilesStep.tsx). It is one call for all the files of a drop, never one for each file, under a job of its own.
//
// A planner still sorts the files nobody has sorted, in its own answer (plannedFilesField): the user may start a plan after a
// sorting that failed.
import { cleanText } from "../../shared/locate-quote.ts";
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { LearnerSubject } from "../learner.ts";
import { sourceTools } from "../sources/tools.ts";
import type { SourceStore } from "../sources/store.ts";
import { kindOf } from "../../shared/first-run.ts";
import { MATERIAL_USES, USE_WORDS, type MaterialRole, type MaterialUse, type SortedFile } from "../../shared/materials.ts";
import { materialRow, setMaterial } from "./uses.ts";

export type { SortedFile };

export const sortedFileSchema = z.object({
  source: z.string().describe("The file's id as the request lists it, for example yours-04."),
  kind: prose.min(2).describe('What the file is, in a few plain words, written as a label that stands beside its name: "Lecture slides, week 3", "Past exam 2024, with answers", "Syllabus". Not a sentence.'),
  uses: z.array(z.enum(MATERIAL_USES)).describe("Every use that fits the file. Empty when the app should not use the file at all."),
});

/** The list a course planner gives beside its plan, when the learner gave the course files of their own. */
export const plannedFilesField = z
  .array(sortedFileSchema)
  .optional()
  .describe("Only when the request lists files of the learner's own: every one of those files, once each, with what it is and what the app may use it for. The request says what each use means.");

/**
 * What a course planner is told when some of the learner's files are not sorted yet: it reads every file anyway, so it says what
 * each is used for in the same call. `roles` holds the files whose teach or gaps the learner has said (settledRoles, uses.ts): the
 * planner keeps it and adds the other uses. Nothing when every file is sorted.
 */
export function sortingLines(ids: readonly string[], roles: ReadonlyMap<string, MaterialRole> = new Map()): string[] {
  if (ids.length === 0) return [];
  const settled = ids.flatMap((id) => {
    const role = roles.get(id);
    return role === undefined ? [] : [`${id} ${role}`];
  });
  return [
    `Sort the learner's files. Not every file a learner gives is material to teach from: there may be a past exam, an answer key or a syllabus among them. In the answer's "files" list, say for each of these files what it is and what the app may use it for: ${ids.join(", ")}.`,
    USES_RULES,
    ...(settled.length === 0 ? [] : [`The learner has already chosen teach or gaps for some of these files: ${settled.join(", ")}. Keep that use for each of them, and add the other uses that fit.`]),
    "Plan concepts only from the files that teach: a concept's passages never name a file that only holds problems, answers or facts about the course.",
    "",
  ];
}

/** What each use means, for every prompt that asks a model to sort files. */
export const USES_RULES = `What a file is used for. A file may have several uses: a lecture with exercises at its end is taught from and gives problems. Give every use that fits, and no use that does not.
- teach: it explains the subject, and it sets what the course covers; notes are written from its text. Lecture notes, slides, a lecture's handout, a textbook chapter, a reading, a guide that explains a topic. Go by what the file is for, not by what could be learned from it: a sheet whose job is to ask questions (a problem set, homework, a discussion sheet, a worksheet, a quiz, a past exam) does not teach, with worked solutions or without. A file that explains and also has exercises teaches, and gives problems too.
- gaps: extra reading. It only adds to the ideas the course's other files teach, and never decides what the course contains: an idea that only it holds is offered to the learner as a suggestion. Give it in place of teach, never with it. It is for two kinds of file. One is a file that the learner's words or the file itself call extra. The other is a sheet of problems whose worked solutions explain something: a method, a technique, a proof or a use of an idea. Give such a sheet gaps beside problems and solutions, so that what only its solutions show is offered to the learner and not lost. A sheet with no solutions, or with bare answers, gets no gaps. For a whole book given beside lecture files, when neither the learner's words nor the file settle it, give teach, and say in the file's kind that it is a textbook.
- problems: it holds problems to work: a problem set, homework, a worksheet, a past exam, a quiz, a textbook's exercises.
- solutions: it holds the answers or worked solutions of problems, its own or another file's: an answer key, a solutions manual.
- marking: it says how answers are marked: a marking scheme, a rubric.
- needed: a problem cannot be done without it, and it is not the problem itself: a data set, starter code, a recording, a formula sheet handed out with an exam.
- facts: it holds facts about the course itself: a syllabus, a schedule, a list of topics, the dates of exams and what each covers.
- no use at all (an empty list): the app should leave the file alone: a form, a cover page, something that is not about the subject.
A writer of notes reads only files marked teach or gaps, so it never reads a bare answer key or a marking scheme: those teach nothing by themselves.`;

const SYSTEM = `You sort the files a learner gave to one course of a personal study app. The app builds the course from the files: it writes notes from what teaches, puts problems into a bank for practice, keeps solutions away from the writers of notes, and reads facts about the course from a syllabus. For each file you say what it is and what the app may use it for. The learner sees your answer beside each file and corrects it where it is wrong.

${USES_RULES}

What the learner wants from the course leads your choice. Where their words say what a file or a kind of file is for ("the textbook is only extra reading", "I want the homework explained, not to do it"), follow them. Where they say nothing about a file, go by what the file is.

How you work: the request shows how each file starts. Where a file's start does not settle what it is, read more of it with read_source, or look for telling words with search_sources. A start seldom shows whether a sheet's solutions explain their steps or only give the answers: read on in such a sheet before you decide about gaps. A file the app could not read has no text: go by its name and by the files around it. Give your answer by calling the output tool, with every file of the request once.`;

/** How much of each file's start the request shows; the model reads further with read_source when that is not enough. */
const START_CHARS = 1500;

/**
 * The most files one sorting call is asked about. A guard against a request that grows without end, not a limit on what is sorted:
 * a course with more files is sorted in several calls. The largest real course had 94 files of the learner's own (2026-12-09).
 */
export const SORT_BATCH = 150;

export interface SortFile {
  id: string;
  /** The name the file had when it was given. */
  name: string;
  /** Where it was inside its zip or folder; null for a file given alone. */
  path: string | null;
  /** The saved text; empty for a file the app keeps and cannot read. */
  text: string;
}

export interface SortInput {
  subject: LearnerSubject;
  /** The titles of the course's sections, in order; empty before the course has a plan. */
  sections: readonly string[];
  /** The files to sort. */
  files: readonly SortFile[];
  /** What the learner wants from the course, as prompt lines (`wantsLines`, librarian/sifting.ts): it leads how the files are used. */
  wants: readonly string[];
  /** The course's files that are sorted already, for comparison. */
  sorted: readonly { id: string; name: string; kind: string; uses: readonly MaterialUse[] }[];
}

const COURSE_KINDS = { taught: "The app planned it from the web.", course: "It is made from the learner's own pages.", class: "The learner takes it in a class, and the app follows the class's own material." } as const;

export function sortPrompt(input: SortInput): string {
  const { subject, sections, files, sorted, wants } = input;
  const lines: string[] = [];
  lines.push(`Sort these files of the learner's ${subject.name} course (subject code ${subject.code}). ${COURSE_KINDS[kindOf(subject)]}`, "");
  lines.push(...wants, "");
  if (sections.length > 0) lines.push("The course's sections, in order:", ...sections.map((s) => `- ${s}`), "");
  if (sorted.length > 0) {
    lines.push("The course's other files, which are sorted already (a file of answers often belongs to one of these):");
    for (const f of sorted) lines.push(`- ${f.id} "${f.name}": ${f.kind === "" ? "(no label)" : f.kind} [${f.uses.length === 0 ? "no use" : f.uses.join(", ")}]`);
    lines.push("");
  }
  lines.push(`THE FILES TO SORT (${files.length})`);
  for (const f of files) {
    const where = f.path === null ? "" : `; it was at "${f.path}"`;
    if (f.text === "") {
      lines.push("", `=== ${f.id} "${f.name}" (the app cannot read what is in this file${where})`);
      continue;
    }
    const whole = f.text.length <= START_CHARS;
    lines.push("", `=== ${f.id} "${f.name}" (${f.text.length} characters${where})`, whole ? "Its whole text:" : `Its first ${START_CHARS} characters:`, cleanText(f.text.slice(0, START_CHARS)).trim());
  }
  lines.push("", "Give what each file is and its uses by calling the output tool.");
  return lines.join("\n");
}

export const sortSchema = z.object({ files: z.array(sortedFileSchema).describe("Every file the request lists, once each.") });

/** Everything wrong with a sorting answer, one plain sentence each. */
export function sortProblems(answer: z.infer<typeof sortSchema>, asked: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  answer.files.forEach((f, i) => {
    if (!asked.has(f.source)) problems.push(`files.${i}: "${f.source}" is not one of the files the request lists.`);
    if (seen.has(f.source)) problems.push(`files.${i}: "${f.source}" is listed twice.`);
    seen.add(f.source);
    if (f.uses.includes("teach") && f.uses.includes("gaps")) problems.push(`files.${i} (${f.source}): a file is taught from, or it only fills gaps; give one of the two.`);
  });
  for (const id of asked) if (!seen.has(id)) problems.push(`"${id}" is missing: give every file the request lists.`);
  return problems;
}

export interface SortDeps {
  call: CallDeps;
  sources: SourceStore;
}

/** Runs one sorting call. A failed call comes back as it is; the files then stay "not sorted yet", with the button that sorts them. */
export async function runSort(deps: SortDeps, input: SortInput): Promise<CallResult<{ files: SortedFile[] }>> {
  const asked = new Set(input.files.map((f) => f.id));
  const result = await runModelCall(deps.call, {
    job: "file_sorter",
    system: SYSTEM,
    prompt: sortPrompt(input),
    shape: defineShape({
      name: "give_file_uses",
      description: "Give what each file is and what the app may use it for.",
      schema: sortSchema,
      extraChecks: (answer) => sortProblems(answer, asked),
    }),
    tools: sourceTools({ store: deps.sources, subject: input.subject.code, db: deps.call.db, reader: "sorter", pagesOnly: true }),
  });
  return result as CallResult<{ files: SortedFile[] }>;
}

/**
 * Writes what a model said of a course's files into the study record, as the app's proposal. The user's own word stands: a file
 * the user sorted keeps its uses, and so does a file that waits for the user to say whether it is a new version of another. A
 * file whose role the learner said keeps it, whatever the model said, so a book the learner called extra reading stays a gap file
 * even when a plan's concept is written from it. Any other file a plan's concept is written from is taught from. Returns the ids
 * that were sorted.
 */
export function applySorted(db: StudyDb, subject: string, files: readonly SortedFile[], known: ReadonlySet<string>, taughtFrom: ReadonlySet<string> = new Set(), clock: Clock = systemClock): string[] {
  const done: string[] = [];
  for (const f of files) {
    if (!known.has(f.source)) continue;
    const row = materialRow(db, subject, f.source);
    if (row !== null && (row.sortedBy === "user" || row.copyOf !== null)) continue;
    const role = row?.role ?? (taughtFrom.has(f.source) ? "teach" : null);
    setMaterial(db, subject, f.source, { uses: withRole(f.uses, role), sortedBy: "app", kind: f.kind.trim() }, clock);
    done.push(f.source);
  }
  return done;
}

/** The uses with this role in force: a file is taught from or only fills gaps, never both, so the role takes the other one's place. */
function withRole(uses: readonly MaterialUse[], role: MaterialRole | null): MaterialUse[] {
  return role === null ? [...uses] : [...uses.filter((u) => u !== "teach" && u !== "gaps"), role];
}

/** A file's uses as a short phrase: "Teach from it, Problems"; "Not used" for none. */
export function usesInWords(uses: readonly MaterialUse[]): string {
  return uses.length === 0 ? "Not used" : uses.map((u) => USE_WORDS[u].name).join(", ");
}
