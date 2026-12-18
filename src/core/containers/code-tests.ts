// The code box's tests (PD-26): the user's file and the item's test program run together in one sealed container start, and code reads
// the test program's marked lines. A model never reads them.
//
// The contract a test program keeps (the item writer is told it, and `testContractText` is the wording):
//   - it receives one command-line argument: `examples` or `all`. With `examples` it runs only the example tests, in order, with ids e1,
//     e2, ...; with `all` it runs those and then the hidden tests, ids h1, h2, ...;
//   - after each test it prints ONE marked line to standard output and flushes it:
//       @@OTTO-TEST@@ <TAB> id <TAB> pass|fail <TAB> expected <TAB> got
//     where a backslash, a new line, a tab or a carriage return inside `expected` or `got` is written as \\, \n, \t or \r;
//   - it prints nothing else of its own. Whatever else the program prints (the user's own output) is shown apart.
// A mark may follow some text on its line (the user printed without a new line first): the text before the mark is the user's own output.
import { createHash, randomBytes } from "node:crypto";
import type { CodeParts } from "../../shared/practice-lists.ts";
import type { DockerCli } from "./docker.ts";
import { SCRATCH_DIR, type Language } from "./languages.ts";
import { runSealed, type SealedRunResult } from "./sealed-run.ts";

/**
 * A guard on one test run (Run, Submit, or the writer's run_tests), longer than a language's own `timeLimitMs` for a single piece of code:
 * warm runs of a sample item took 0.5 to 1.8 s in all ten languages, but a run right after Docker had been idle took 18.2 s (Python, the
 * first run of a session, 2026-12-01), close to the 20 s language limit. 60 s is about three times that. A run stopped by it counts as not
 * yet, with the work kept.
 */
export const CODE_TESTS_TIME_LIMIT_MS = 60_000;

export const TEST_MARK = "@@OTTO-TEST@@";

/** Which tests a run covers: the example tests the user sees (Run), or every test (Submit). */
export type TestScope = "examples" | "all";

/** One test the item declares: its id in the marked line, what it checks, and whether it is hidden from the user. */
export interface DeclaredTest {
  id: string;
  name: string;
  hidden: boolean;
}

/** The tests of an item, in the order a test program runs them: e1, e2, ..., then h1, h2, ... (the lists in `CodeParts` give the order). */
export function declaredTests(parts: Pick<CodeParts, "exampleTests" | "hiddenTests">): DeclaredTest[] {
  return [
    ...parts.exampleTests.map((name, i) => ({ id: `e${i + 1}`, name, hidden: false })),
    ...parts.hiddenTests.map((name, i) => ({ id: `h${i + 1}`, name, hidden: true })),
  ];
}

// ---- What a run keeps ---------------------------------------------------------------------------------------

/** One declared test as a run found it. `reported` is false when the test program never printed a line for it. */
export interface CodeTestResult {
  id: string;
  name: string;
  hidden: boolean;
  reported: boolean;
  passed: boolean;
  expected: string;
  got: string;
}

/** What one run of the tests found, as the attempt keeps it (`practice_attempts.tests`). */
export interface CodeTestsRecord {
  language: string;
  scope: TestScope;
  results: CodeTestResult[];
  /** What the user's own code printed to standard output, apart from the marked lines. */
  userOutput: string;
  /**
   * The part of `userOutput` the user may see: what was printed before an example test's line, and after the last test when that was an
   * example test. What was printed while a hidden test ran is left out, so a program that prints its input does not show the hidden tests'
   * inputs. Absent in a record kept before it existed (then `userOutput` is shown).
   */
  shownOutput?: string;
  /** What was printed to standard error: compiler messages, an exception's text. */
  errorOutput: string;
  /** In plain words, what went wrong besides a failed test (a stop at the time limit, a build error); null when nothing did. */
  problem: string | null;
  timedOut: boolean;
  durationMs: number;
  /** Every test of the scope reported, every one passed, and the run was not stopped. */
  allPassed: boolean;
}

// ---- The project's files ---------------------------------------------------------------------------------------

export interface ProjectFile {
  name: string;
  content: string;
}

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/** What is wrong with a data file's name for this language, in a plain sentence; null when it may be used. */
export function dataFileProblem(language: Language, name: string): string | null {
  if (!FILE_NAME.test(name)) return `The data file "${name}" must have a plain name: letters, digits, dots, dashes and underscores, with no folder.`;
  const taken = [language.project.userFile, language.project.testFile, ...language.project.reserved];
  if (taken.includes(name)) return `The data file "${name}" has a name the code box uses itself. Pick another name.`;
  return null;
}

/** The files of one run: the user's file, the test program and the data files, in the order they are written. */
export function projectFiles(language: Language, userCode: string, testProgram: string, dataFiles: readonly ProjectFile[]): ProjectFile[] {
  return [
    { name: language.project.userFile, content: userCode },
    { name: language.project.testFile, content: testProgram },
    ...dataFiles,
  ];
}

/**
 * The shell script that goes in on standard input: it writes each file into /work, then runs the language's fixed steps. Each file is
 * written with a quoted here-document, so nothing in a file is ever read as a shell command; the end marker is made of random letters and
 * chosen again if it happens to occur in any file. File names are checked before (`dataFileProblem`), so nothing else is ever in the script.
 */
export function projectScript(language: Language, files: readonly ProjectFile[]): string {
  const all = files.map((f) => f.content).join("\n");
  let end = "";
  do end = `OTTO_END_${randomBytes(6).toString("hex")}`;
  while (all.includes(end));
  const parts = files.map((f) => `cat > '${SCRATCH_DIR}/${f.name}' <<'${end}'\n${f.content.endsWith("\n") || f.content === "" ? f.content : `${f.content}\n`}${end}`);
  return `${parts.join("\n")}\n${language.project.steps}\n`;
}

// ---- Reading a run ---------------------------------------------------------------------------------------------

const UNESCAPES: Record<string, string> = { "\\": "\\", n: "\n", t: "\t", r: "\r" };
const unescape = (text: string): string => text.replace(/\\([\\ntr])/g, (_m, c: string) => UNESCAPES[c] ?? c);

interface Reported {
  passed: boolean;
  expected: string;
  got: string;
}

/**
 * Splits standard output into the test program's marked lines and everything else. Where an id is reported twice the later line wins: the
 * test program prints after the test ran, and anything the user's code printed during it came before; `repeated` names each such id. `segments` gives what was printed
 * before each test's line, by that test's id, and `tail` what came after the last one.
 */
export function readMarkedLines(stdout: string): { reported: Map<string, Reported>; repeated: string[]; userOutput: string; segments: { id: string; text: string }[]; tail: string } {
  const reported = new Map<string, Reported>();
  const repeated: string[] = [];
  const other: string[] = [];
  const segments: { id: string; text: string }[] = [];
  let pending: string[] = [];
  for (const line of stdout.split("\n")) {
    const at = line.indexOf(TEST_MARK);
    if (at === -1) {
      other.push(line);
      pending.push(line);
      continue;
    }
    const fields = line.slice(at + TEST_MARK.length).replace(/\r$/, "").replace(/^\t/, "").split("\t");
    const status = (fields[1] ?? "").trim().toLowerCase();
    if ((fields[0] ?? "") === "" || (status !== "pass" && status !== "fail")) {
      other.push(line);
      pending.push(line);
      continue;
    }
    const id = (fields[0] ?? "").trim();
    if (reported.has(id) && !repeated.includes(id)) repeated.push(id);
    reported.set(id, { passed: status === "pass", expected: unescape(fields[2] ?? ""), got: unescape(fields.slice(3).join("\t")) });
    const before = line.slice(0, at);
    if (before !== "") {
      other.push(before);
      pending.push(before);
    }
    segments.push({ id, text: pending.join("\n") });
    pending = [];
  }
  return { reported, repeated, userOutput: other.join("\n").replace(/\s+$/, ""), segments, tail: pending.join("\n").replace(/\s+$/, "") };
}

/** True when Docker itself failed (it could not start the container, or lost its engine), which is no verdict on the user's code. */
export function dockerFailed(run: Pick<SealedRunResult, "exitCode" | "startError" | "stderr">): boolean {
  if (run.startError !== null) return true;
  return run.exitCode === 125 && /^docker: |Error response from daemon|Cannot connect to the Docker daemon|error during connect/m.test(run.stderr);
}

/** What a run of the test program found, as a record. `declared` is every test of the item; only those of `scope` count. */
export function readTestOutput(language: Language, declared: readonly DeclaredTest[], scope: TestScope, run: SealedRunResult): CodeTestsRecord {
  const { reported, userOutput, segments, tail } = readMarkedLines(run.stdout);
  const hiddenIds = new Set(declared.filter((t) => t.hidden).map((t) => t.id));
  // What the user may see of their own output: not what was printed while a hidden test ran.
  const lastId = segments.at(-1)?.id;
  const shownOutput = [...segments.filter((s) => !hiddenIds.has(s.id)).map((s) => s.text), lastId !== undefined && hiddenIds.has(lastId) ? "" : tail]
    .filter((t) => t.trim() !== "")
    .join("\n")
    .replace(/\s+$/, "");
  const wanted = declared.filter((t) => scope === "all" || !t.hidden);
  // A hidden test's line is never read in an examples run, even if the test program printed it.
  const results = wanted.map((t): CodeTestResult => {
    const line = reported.get(t.id);
    return { id: t.id, name: t.name, hidden: t.hidden, reported: line !== undefined, passed: line?.passed === true, expected: line?.expected ?? "", got: line?.got ?? "" };
  });
  const missing = results.filter((r) => !r.reported).length;
  const errorOutput = run.stderr.replace(/\s+$/, "");
  let problem: string | null = null;
  if (run.timedOut) {
    problem = `The run took longer than ${CODE_TESTS_TIME_LIMIT_MS / 1000} seconds and was stopped${missing > 0 ? `, so ${missing === results.length ? "no test" : `${missing} ${missing === 1 ? "test" : "tests"}`} reported a result` : ""}.`;
  } else if (missing > 0) {
    problem =
      missing === results.length
        ? "No test reported a result. The program stopped before the tests ran: your code may not build or load. Its error text is below."
        : `The program ended before ${missing === 1 ? "one test" : `${missing} tests`} reported a result (exit code ${run.exitCode ?? "none"}). Its error text is below.`;
  }
  return {
    language: language.id,
    scope,
    results,
    userOutput,
    shownOutput,
    errorOutput,
    problem,
    timedOut: run.timedOut,
    durationMs: run.durationMs,
    allPassed: results.length > 0 && missing === 0 && !run.timedOut && results.every((r) => r.passed),
  };
}

// ---- Running ----------------------------------------------------------------------------------------------------

export interface TestRunRequest {
  /** The checking container, as named in Docker's store. */
  image: string;
  language: Language;
  files: readonly ProjectFile[];
  scope: TestScope;
}

/** One sealed container start that writes the files, builds them together when the language builds, and runs the test program. */
export function runProject(docker: DockerCli, request: TestRunRequest, containerName?: () => string): Promise<SealedRunResult> {
  return runSealed(docker, { image: request.image, code: projectScript(request.language, request.files), language: request.language, project: { scope: request.scope }, timeoutMs: CODE_TESTS_TIME_LIMIT_MS }, containerName);
}

/** The scope word and the test file's contract, in the plain wording the item writer reads (one block for every language). */
export function testContractText(language: Language): string {
  const { userFile, testFile, loads } = language.project;
  return [
    `The files, all in one folder (/work, the current folder): the user's file ${userFile}, your test program ${testFile}, and any data files you give. ${loads}`,
    `Run order: the test program is started with one argument, \`examples\` or \`all\`. With \`examples\` it runs only the example tests; with \`all\` it runs the example tests and then the hidden tests. The example tests are e1, e2, ... in the order of exampleTests; the hidden tests are h1, h2, ... in the order of hiddenTests.`,
    `After each test the program prints ONE line to standard output and flushes it. The line is the text ${TEST_MARK}, a tab, the test's id, a tab, \`pass\` or \`fail\`, a tab, what was expected, a tab, and what came. Inside "what was expected" and "what came" write a backslash as \\\\, a new line as \\n, a tab as \\t. Print nothing else of your own: anything else printed (by the user's code) is shown to the user as their own output.`,
    "Each test is run so that an error inside it (an exception, a bad index) is caught and reported as `fail` with the error's text as what came; the next test still runs. Compare with the language's own equality; for decimals compare within a small tolerance.",
    "The program ends normally after the last test whether tests passed or failed. A test's input and expected value are written into the test program itself, or read from a data file you give.",
  ].join("\n");
}

/** A short fingerprint of what a run was given, so a clean run can be matched to the finished item. */
export function projectFingerprint(language: Language, solution: string, testProgram: string, dataFiles: readonly ProjectFile[]): string {
  const sorted = [...dataFiles].sort((a, b) => (a.name < b.name ? -1 : 1));
  return createHash("sha256").update(JSON.stringify([language.id, solution, testProgram, sorted.map((f) => [f.name, f.content])])).digest("hex");
}
