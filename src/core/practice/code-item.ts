// Code box items (PD-26): what an item's code parts must hold, running the tests on the user's code in the subject's checking container, and
// what the window and the conversation are told of a run. The tests run in the same sealed box as every run of code (RD-60), through the
// container's own start; the app never runs the user's code anywhere else.
import type { CodeChecking } from "../containers/code-tool.ts";
import { dataFileProblem, dockerFailed, projectFiles, readTestOutput, runProject, declaredTests, type CodeTestsRecord, type TestScope } from "../containers/code-tests.ts";
import { languageById, type Language } from "../containers/languages.ts";
import { RUN_OUTPUT_LIMIT_BYTES } from "../containers/sealed-run.ts";
import { logEvent } from "../events.ts";
import { systemClock, type Clock } from "../clock.ts";
import type { StudyDb } from "../db.ts";
import type { CodeBoxStatus, CodeBoxView, TestsView } from "../../shared/practice-item.ts";
import type { CodeParts, ItemContent } from "../../shared/practice-lists.ts";

/** True when an item of the code box has tests the app runs: Run and Submit then run them in the container. */
export function hasTests(content: ItemContent): boolean {
  return content.workspace === "code_box" && content.checks.includes("tests") && content.code !== null && content.code.testProgram.trim() !== "" && content.code.exampleTests.length > 0;
}

/** How many spaces the Tab key inserts in a language: two where the language's own style is two, four otherwise. */
export function indentOf(languageId: string): number {
  return ["javascript", "ruby", "r"].includes(languageId) ? 2 : 4;
}

/** The problems with an item's code parts, one plain sentence each; none when they may be kept. The run of the reference is checked apart (`referenceRunProblems`). */
export function codePartsProblems(parts: CodeParts, language: Language): string[] {
  const problems: string[] = [];
  if ((parts.solution ?? "").trim() === "") problems.push(`code.solution: give the reference solution as the user's file (${language.project.userFile}), the code that passes every test.`);
  if (parts.testProgram.trim() === "") problems.push(`code.testProgram: give the test program (${language.project.testFile}).`);
  if (parts.hiddenTests.length === 0) problems.push("code.hiddenTests: give at least one hidden test. Submit also runs cases the user did not see.");
  for (const [which, list] of [["exampleTests", parts.exampleTests], ["hiddenTests", parts.hiddenTests]] as const) {
    if (new Set(list.map((t) => t.trim().toLowerCase())).size !== list.length) problems.push(`code.${which}: two tests are described by the same line.`);
  }
  const names = new Set<string>();
  for (const f of parts.dataFiles) {
    const bad = dataFileProblem(language, f.name);
    if (bad !== null) problems.push(`code.dataFiles: ${bad}`);
    if (names.has(f.name)) problems.push(`code.dataFiles: two data files are named "${f.name}".`);
    names.add(f.name);
  }
  if (parts.starter !== undefined && parts.starter !== null && parts.solution !== undefined && parts.starter.trim() === parts.solution.trim()) problems.push("code.starter: the starting file is the whole solution. Give a starting file with the work left to the user, or null.");
  return problems;
}

// ---- What the window and the Teacher are told of a run ---------------------------------------------------------------

/** A run as the window shows it: a hidden test shows what kind of case it is and whether it passed, never its input, expected value or result. */
export function testsView(record: CodeTestsRecord): TestsView {
  return {
    scope: record.scope,
    tests: record.results.map((r) => ({ id: r.id, name: r.name, hidden: r.hidden, reported: r.reported, passed: r.passed, expected: r.hidden || !r.reported ? null : r.expected, got: r.hidden || !r.reported ? null : r.got })),
    passedCount: record.results.filter((r) => r.passed).length,
    userOutput: record.shownOutput ?? record.userOutput,
    errorOutput: record.errorOutput,
    problem: record.problem,
    allPassed: record.allPassed,
    durationMs: record.durationMs,
  };
}

/** What a stored attempt's `tests` is, if it is a record this slice wrote (an older attempt, or any other JSON, is not). */
export function isTestsRecord(v: unknown): v is CodeTestsRecord {
  return typeof v === "object" && v !== null && Array.isArray((v as CodeTestsRecord).results) && typeof (v as CodeTestsRecord).scope === "string";
}

/** The test results in plain words, for the conversation and the judge: each test with how it went. Unlike the window, it tells the hidden tests' values too. */
export function testsText(record: CodeTestsRecord): string {
  const lines = record.results.map((r) => {
    const how = !r.reported ? "no result" : r.passed ? "passed" : `FAILED (expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.got)})`;
    return `- ${r.id}${r.hidden ? " (hidden)" : ""}: ${r.name}: ${how}`;
  });
  const parts = [`${record.results.filter((r) => r.passed).length} of ${record.results.length} tests passed (${record.scope === "all" ? "every test, the hidden ones too" : "the example tests"}).`, ...lines];
  if (record.problem !== null) parts.push(record.problem);
  if (record.userOutput.trim() !== "") parts.push("What the learner's own code printed:", record.userOutput);
  if (record.errorOutput.trim() !== "") parts.push("The error text:", record.errorOutput);
  return parts.join("\n");
}

/** What the code box shows of an item: its language, whether it has tests, and its data files. */
export function codeBoxView(content: ItemContent): CodeBoxView | null {
  if (content.workspace !== "code_box" || content.code === null) return null;
  return { languageName: languageById(content.code.language)?.name ?? content.code.language, tests: hasTests(content), dataFiles: content.code.dataFiles.map((f) => ({ name: f.name, content: f.content })), indent: indentOf(content.code.language) };
}

// ---- Running the tests ---------------------------------------------------------------------------------------------

export interface CodeRunDeps {
  db: StudyDb;
  clock?: Clock;
  codeChecking?: CodeChecking;
}

const ENGINE_TEXT = {
  docker_missing: "Docker Desktop is not installed on this computer, so code cannot be run. Settings > Checking code can install it.",
  docker_stopped: "Docker Desktop did not start, so code cannot be run. Open it from the Start menu. The app notices when it runs.",
} as const;

async function firstBox(deps: CodeRunDeps, courses: string | readonly string[], language: string) {
  for (const subject of typeof courses === "string" ? [courses] : courses) {
    const offer = await deps.codeChecking?.offerFor(subject);
    const offered = offer?.languages.find((o) => o.language === language);
    if (offer && offered) return { subject, offer, offered };
  }
  return null;
}

/** Whether the code box can run this subject's code in this language now, and if not why, in a plain sentence. */
export async function codeBoxStatus(deps: CodeRunDeps, courses: string | readonly string[], languageId: string): Promise<CodeBoxStatus> {
  const language = languageById(languageId);
  const name = language?.name ?? languageId;
  if (await firstBox(deps, courses, languageId)) return { ready: true };
  const engine = (await deps.codeChecking?.engine?.()) ?? "running";
  if (engine !== "running") return { ready: false, reason: engine === "missing" ? "docker_missing" : "docker_stopped", text: ENGINE_TEXT[engine === "missing" ? "docker_missing" : "docker_stopped"] };
  return { ready: false, reason: "no_container", text: `This course has no ${name} checking container yet, so the code cannot be run. The app can look for the tools and download them once you confirm.` };
}

export type TestRunOutcome =
  /** The tests ran: the record says how each went. */
  | { kind: "ran"; record: CodeTestsRecord }
  /** There is no ready container (or Docker is not running): nothing ran, and no verdict can be given. */
  | { kind: "unavailable"; status: Extract<CodeBoxStatus, { ready: false }> }
  /** Something other than the user's code stopped the run (Docker failed, or the output was cut): no verdict can be given. */
  | { kind: "failed"; reason: string };

/**
 * Runs the item's tests on the user's code, in the subject's checking container for the item's language (never anywhere else), in one
 * container start. `examples` runs only the example tests (Run); `all` runs every test (Submit).
 */
export async function runItemTests(deps: CodeRunDeps, courses: string | readonly string[], parts: CodeParts, userCode: string, scope: TestScope): Promise<TestRunOutcome> {
  const language = languageById(parts.language);
  if (language === null) return { kind: "failed", reason: `The app cannot run ${parts.language} code.` };
  const box = await firstBox(deps, courses, language.id);
  if (!box) {
    const status = await codeBoxStatus(deps, courses, language.id);
    if (!status.ready) return { kind: "unavailable", status };
    return { kind: "failed", reason: "The checking container could not be found. Press Run again in a moment." };
  }
  const { subject, offer, offered } = box;
  const run = await runProject(offer.docker, { image: offered.image, language, files: projectFiles(language, userCode, parts.testProgram, parts.dataFiles), scope });
  const record = readTestOutput(language, declaredTests(parts), scope, run);
  logEvent(
    deps.db,
    "practice_tests_run",
    { subject, language: language.id, scope, durationMs: run.durationMs, exitCode: run.exitCode, timedOut: run.timedOut, outputCut: run.outputCut, tests: record.results.length, passed: record.results.filter((r) => r.passed).length, startFailed: run.startError !== null },
    deps.clock ?? systemClock,
  );
  if (dockerFailed(run)) return { kind: "failed", reason: `Docker could not run the tests (${run.startError ?? (run.stderr.trim().split("\n")[0] || "it stopped")}). Nothing was counted. Try again.` };
  if (run.outputCut) return { kind: "failed", reason: `Your program printed more than ${RUN_OUTPUT_LIMIT_BYTES / 1024} KB, so the results were cut off and cannot be read. Print less and try again. Nothing was counted.` };
  return { kind: "ran", record };
}
