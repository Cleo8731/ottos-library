// The one-line summary of the last Run, shown right under the code editor (M79): how many example tests passed and how long the run took,
// or that the code could not run, or that it is running now. The full result (TestResults) is under it.
import type { TestsView } from "../../shared/practice-item.ts";

/** A run's length in plain words: "0.4 s", "4.8 s". */
export const seconds = (ms: number): string => (ms < 950 ? `${Math.max(1, Math.round(ms / 100) / 10)} s` : `${(ms / 1000).toFixed(1)} s`);

/** The first line of some text that has a word in it; "" when there is none. */
export function firstLine(text: string): string {
  return text.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "";
}

/**
 * The line of an error's text that says what went wrong. A compiler puts it first ("main.cpp:3:5: error: ..."). Python's
 * traceback, and its syntax errors, start with "Traceback ..." or a `File "...", line N` line and put it last
 * ("SyntaxError: invalid syntax"), so for those the last line with a word in it is used.
 */
export function errorLine(text: string): string {
  const first = firstLine(text);
  if (!/^(Traceback \(most recent call last\)|File ")/.test(first)) return first;
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  return lines[lines.length - 1]?.trim() ?? first;
}

/** What the line under the editor says: a tone for its colour, the words, and the run's length (null when there is none to tell). */
export interface RunSummary {
  tone: "running" | "good" | "bad";
  text: string;
  took: string | null;
}

/** The Run that is under way, or has finished with a result, or has failed to start (reason); null when there has been no Run. */
export function summarizeRun(state: { running: boolean; run: TestsView | null; failure: string | null }): RunSummary | null {
  if (state.running) return { tone: "running", text: "Running…", took: null };
  if (state.failure !== null) return { tone: "bad", text: `Could not run: ${firstLine(state.failure) || "the run did not start."}`, took: null };
  const run = state.run;
  if (run === null) return null;
  const total = run.tests.length;
  // No test reported a result: the code did not build or load, or the run was stopped. The compiler's or the language's own first line says why.
  if (total > 0 && run.tests.every((t) => !t.reported)) {
    return { tone: "bad", text: `Could not run: ${errorLine(run.errorOutput) || firstLine(run.problem ?? "") || "no test reported a result."}`, took: seconds(run.durationMs) };
  }
  if (total === 0) return { tone: "bad", text: "There were no example tests to run", took: null };
  const tests = total === 1 ? "example test" : "example tests";
  const text = run.allPassed ? (total === 1 ? "The example test passed" : `All ${total} example tests passed`) : `${run.passedCount} of ${total} ${tests} passed`;
  return { tone: run.allPassed ? "good" : "bad", text, took: seconds(run.durationMs) };
}
