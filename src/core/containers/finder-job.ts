// The tool finder's model call (RD-61, RD-64): given a subject's approved plan, it names the programming languages the
// subject's Review questions and lessons could be checked in by running code, and for each language that has a library
// index the libraries to put into its box. It picks tools only and adds nothing to the course. The languages it may
// name are the rows of the table in languages.ts; the app refuses any other.
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape } from "../calls/output-shape.ts";
import type { SubjectMode } from "../../shared/first-run.ts";
import { LANGUAGES, PYTHON, indexName, isLibraryName, languageById, normalizeLibraryName } from "./languages.ts";

/** What the finder reads about a subject: its name and kind, and the approved concepts. */
export interface FinderInput {
  subjectName: string;
  mode: SubjectMode;
  concepts: { title: string; idea: string }[];
}

/** One line for each language of the table, as the finder reads them. */
function languageLines(): string {
  return LANGUAGES.map((l) => {
    const index = indexName(l);
    return `- "${l.id}": ${l.name}. Base image ${l.image}. ${index === null ? "Its standard library only; no libraries can be added yet." : `Libraries from ${index}.`}`;
  }).join("\n");
}

const SYSTEM = `You are the tool finder of a personal study app. The app can check an answer by running a short piece of code in a sealed box on the learner's computer. The box has no internet and cannot see the learner's files, so every library the code needs must be put into the box beforehand. Your job is to name the programming languages the course's answers could be checked in, and the libraries those need.

You read the plan of one course the learner has just said yes to: its subject and its concepts, each with a one-sentence description. You name the languages and libraries that the course's Review questions and lessons could be checked with. The writers of those questions and lessons use them to work out an answer or to check one, for example to check a derivative with sympy in Python, or to check what a Go program prints.

The languages the app can run (you may name only these, by the id in quotes):
${languageLines()}
SQL has no language of its own here: SQL is checked by running it in Python, which has SQLite built in. So a course on SQL gets "python".

How you work:
1. Read the concepts and think about which of them have answers that code could work out or check: sums, algebra, statistics, chemical amounts, units, dates, text processing, the behaviour of a data structure, small programs.
2. Pick the language or languages that fit the course. A course about a programming language gets that language (and only others if the course really uses them). A course with no programming language of its own, such as maths or statistics, usually gets "python", the usual choice for computing answers; pick another language from the list when it fits the subject better. Name more than one only when the course really uses more than one.
3. Use WebSearch when you are not sure that a library exists, what it is called in its index, or whether it is the usual choice for the job. Name a library the way its index spells it ("scikit-learn", not "sklearn"). A language's own standard library is always in the box, so never name a library that ships with the language.
4. Give the answer by calling the output tool.

What to pick:
- Name only libraries that would really help check this course's questions. A small list that fits is better than a long list that might. There is no number you must reach. A language with no library index has no libraries.
- Prefer well-known libraries that install as ready-made packages (no compiling). The box has no compiler for them.
- You pick tools only. You do not add, remove or change any concept of the course, and you do not write questions.
- A course that needs no code check is a fine answer. A course of plain facts, such as dates, definitions or the history of a subject, may need none. When running code could not check anything in this course, set "checkable" to false and leave the language list empty. When code could check some of it, set "checkable" to true and name at least one language, even if it has no libraries.
- Give each library one plain line on why this course could use it, written to the learner, with a concept of the course as the example ("Checks the algebra in Solving equations").
- For each language, the base is the official Docker Hub image the box is built on. Choose the image listed above unless a library you name needs a different version of the same image.

Write in plain, everyday words. One idea per sentence.`;

export function finderPrompt(input: FinderInput): string {
  const lines: string[] = [];
  lines.push(`Subject: ${input.subjectName}`);
  lines.push(
    input.mode === "course"
      ? "Kind: a course made from the learner's own pages. It teaches only what those pages hold, so pick tools for the concepts below, not for anything beyond them."
      : "Kind: a course the app planned from the web.",
  );
  lines.push("", "The course's concepts, each with the idea its note holds:");
  lines.push(input.concepts.length === 0 ? "(The course has no concepts.)" : input.concepts.map((c) => `- ${c.title}: ${c.idea}`).join("\n"));
  lines.push("", "Name the languages and libraries that this course's questions and lessons could be checked with, or say that none are needed.");
  return lines.join("\n");
}

const finderSchema = z.object({
  checkable: z
    .boolean()
    .describe("True when running code could check some of this course's questions or lessons. False when it could check none of them (a course of plain facts), in which case the language list is empty."),
  summary: z.string().min(1).describe("One or two plain sentences to the learner: what the code could check in this course, or why it could check nothing."),
  languages: z
    .array(
      z.object({
        language: z.string().describe(`The language's id from the list: ${LANGUAGES.map((l) => l.id).join(", ")}.`),
        base: z.string().describe(`The official image the language's box is built on, with its tag, such as ${PYTHON.image}.`),
        libraries: z
          .array(
            z.object({
              name: z.string().describe("The library's name in its index, such as sympy on PyPI or lodash on npm."),
              why: z.string().min(1).describe("One plain line to the learner on why this course could use it."),
            }),
          )
          .describe("The libraries to put into this language's box: none when its standard library is enough, and always none for a language with no library index."),
      }),
    )
    .describe("The languages to put boxes in for, each with its base image and libraries. Empty when nothing is checkable."),
});

export type FinderAnswer = z.infer<typeof finderSchema>;

/** The problems with a finder answer that a schema cannot say; each is one sentence the finder reads when its answer is sent back. */
export function finderProblems(answer: FinderAnswer): string[] {
  const problems: string[] = [];
  const ids = LANGUAGES.map((l) => l.id).join(", ");
  const seen = new Set<string>();
  answer.languages.forEach((entry, i) => {
    const at = `languages.${i}`;
    const id = entry.language.trim();
    const language = languageById(id);
    if (language === null) {
      problems.push(`${at}.language: "${entry.language}" is not a language the app can run. Use one of: ${ids}.`);
      return;
    }
    if (seen.has(language.id)) problems.push(`${at}.language: "${id}" is named twice.`);
    seen.add(language.id);
    if (!language.basePattern.test(entry.base.trim())) problems.push(`${at}.base: "${entry.base}" is not an official ${language.name} image the app uses (for example ${language.image}).`);
    if (language.index === null && entry.libraries.length > 0) problems.push(`${at}.libraries: ${language.name} has no library index the app can use yet, so leave its list empty.`);
    const names = new Set<string>();
    entry.libraries.forEach((l, j) => {
      if (!isLibraryName(language, l.name.trim())) problems.push(`${at}.libraries.${j}.name: "${l.name}" is not a library name on ${indexName(language) ?? "any index"}.`);
      const key = normalizeLibraryName(language, l.name.trim());
      if (names.has(key)) problems.push(`${at}.libraries.${j}.name: "${l.name}" is named twice.`);
      names.add(key);
    });
  });
  if (!answer.checkable && answer.languages.length > 0) problems.push('languages: a course that code could check nothing in ("checkable" false) has no languages. Leave the list empty, or set "checkable" to true.');
  if (answer.checkable && answer.languages.length === 0) problems.push('languages: a course that code could check ("checkable" true) needs at least one language. A course with no programming language of its own gets "python".');
  return problems;
}

/** Runs the finder for one subject. The call may search the web; nothing it names is trusted until the registry has been asked. */
export async function runFinder(call: CallDeps, input: FinderInput): Promise<CallResult<FinderAnswer>> {
  return runModelCall(call, {
    job: "tool_finder",
    system: SYSTEM,
    prompt: finderPrompt(input),
    shape: defineShape({
      name: "give_tools",
      description: "Gives the languages and libraries this course could be checked with, or says that none are needed.",
      schema: finderSchema,
      extraChecks: finderProblems,
    }),
    webSearch: true,
  });
}
