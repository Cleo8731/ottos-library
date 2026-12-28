// Whether a solution of one file answers a problem of another (the user, 2026-12-27: the app decides this, because a learner cannot).
//
// The call that reads a file sees the earlier problems by title and summary only, and the solutions kept from earlier files by their
// first words. Where that is not enough it marks the pair as doubtful. This second step of the same job shows the model each doubtful
// pair in full, the problem and the solution, and asks for a yes or a no. A yes makes the solution the problem's answer key. After a no
// the problem stays without one, and the app works out its own reference when it is needed.
import * as z from "zod/v4";
import { runModelCall, type CallDeps, type CallResult } from "../calls/call.ts";
import { defineShape, prose } from "../calls/output-shape.ts";
import { cleanText } from "../../shared/locate-quote.ts";

/** A solution, and the problem it may answer. */
export interface DoubtfulPair {
  /** The kept solution's number. */
  id: number;
  problem: { title: string; statement: string; file: string; needsFigure: boolean };
  solution: { text: string; label: string; file: string };
}

const solutionCheckSchema = z.object({
  pairs: z
    .array(
      z.object({
        pair: z.number().int().describe("The pair's number, as the request gives it."),
        why: prose.min(8).describe("What you compared and what fits or does not, in a sentence or two. Write it before you decide."),
        answers: z.boolean().describe("True when the solution is a right answer key for this very problem."),
      }),
    )
    .describe("Every pair of the request, once each."),
});

export type SolutionCheckAnswer = z.infer<typeof solutionCheckSchema>;

/** Everything wrong with an answer, one plain sentence each: every pair is decided exactly once. */
export function solutionCheckProblems(answer: SolutionCheckAnswer, ids: ReadonlySet<number>): string[] {
  const problems: string[] = [];
  const seen = new Set<number>();
  for (const p of answer.pairs) {
    if (!ids.has(p.pair)) problems.push(`There is no pair number ${p.pair} in the request.`);
    if (seen.has(p.pair)) problems.push(`Pair ${p.pair} is decided twice.`);
    seen.add(p.pair);
  }
  for (const id of ids) if (!seen.has(id)) problems.push(`Pair ${id} is not decided.`);
  return problems;
}

export const SOLUTION_CHECK_SYSTEM = `You decide whether a solution belongs to a problem, for a personal study app. Both come from the files of a learner's course. From titles and summaries alone the app could not tell whether they belong together, so you get both in full.

What your answer does. After a yes, the app keeps the solution as this problem's answer key: the learner's work is marked by it, and its steps are what the learner is shown. The learner is still learning the subject and cannot tell a wrong key from a right one, so nobody looks at your answer after you. After a no, the problem simply has no solution from the files, and the app works one out itself later. So a missed match costs little, while a wrong one marks right work as wrong or teaches steps that belong to something else.

How to decide. Work out the problem yourself first. Then read the solution as someone who marks by it: does it answer what this problem asks, about the same given facts, so that a learner who wrote it would be right, and one who followed its steps would be following this problem? Files of one course often hold close relatives of a problem: the same exercise from another year with a number or a condition changed, a variant, another part of the same question. The solution of a relative is not this problem's solution, even where its final result happens to be the same. Other names for the same things, another notation, a shorter or longer way to the same answer, and damage from reading the file (lost spaces, broken symbols, missing line breaks) do not matter.

When you still cannot tell after that, say no.`;

export function solutionCheckPrompt(subject: string, pairs: readonly DoubtfulPair[]): string {
  const lines = [`The course: ${subject}.`, ""];
  for (const p of pairs) {
    lines.push(
      `=== Pair ${p.id} ===`,
      `THE PROBLEM, "${p.problem.title}", from the file "${p.problem.file}"${p.problem.needsFigure ? " (it has a figure that this text does not show in full)" : ""}:`,
      p.problem.statement,
      "",
      `THE SOLUTION, from the file "${p.solution.file}"${p.solution.label === "" ? "" : `, there called "${p.solution.label}"`}:`,
      p.solution.text,
      "",
    );
  }
  lines.push("Decide every pair by calling the output tool.");
  return cleanText(lines.join("\n"));
}

/** Runs the call for a course's doubtful pairs. It is the reader's own kind of task, so it shares the reader's model setting. */
export async function runSolutionCheck(deps: { call: CallDeps }, subject: string, pairs: readonly DoubtfulPair[]): Promise<CallResult<SolutionCheckAnswer>> {
  const ids = new Set(pairs.map((p) => p.id));
  const result = await runModelCall(deps.call, {
    job: "problem_reader",
    system: SOLUTION_CHECK_SYSTEM,
    prompt: solutionCheckPrompt(subject, pairs),
    shape: defineShape({
      name: "decide_solutions",
      description: "Say for every pair whether the solution is a right answer key for the problem.",
      schema: solutionCheckSchema,
      extraChecks: (answer) => solutionCheckProblems(answer, ids),
    }),
  });
  return result as CallResult<SolutionCheckAnswer>;
}
