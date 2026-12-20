// The code tool (RD-60, RD-64): `run_code`, a tool that lets the Teacher (lessons, re-teaches) and the Review question
// writer run a short piece of code in a sealed container to work out or check an answer. It is offered only when
// the Docker engine is running and the subject has a ready checking container, and only when the writer chooses
// to use it: nothing requires a run. Each ready language of the subject is one choice of its `language` field. A run
// that fails is an ordinary reply the model reads, never an error that fails the call. The Practice judge gets the tool
// "later": offered from the study record alone, with Docker looked at (and started) only when the judge first asks to run
// code, so a verdict that needs no run never waits for Docker.
//
// A "worked out" source may say it was "checked by running code". That claim stands only when a run in the same
// call finished cleanly: each call gets its own `CodeRuns`, the tool notes every run in it, and the writers'
// checks refuse a claim with no clean run behind it (`checkedClaimProblem`).
import * as z from "zod/v4";
import type { StudyDb } from "../db.ts";
import { systemClock, type Clock } from "../clock.ts";
import { logEvent } from "../events.ts";
import { lensesOf } from "../librarian/lenses.ts";
import { defineAppTool, type AppTool, type AppToolReply } from "../calls/app-tools.ts";
import type { JobName } from "../calls/jobs.ts";
import { spawnRunner, type CommandRunner } from "./command-runner.ts";
import { dockerCliOf, findDocker, lookAtImage, type DockerCli, type DockerState, type EngineWait, type ImageLook } from "./docker.ts";
import { isImageReference } from "./names.ts";
import { RUN_OUTPUT_LIMIT_BYTES, runSealed, wakeEngine, type SealedRunResult } from "./sealed-run.ts";
import { CODE_TESTS_TIME_LIMIT_MS, dataFileProblem, dockerFailed, projectFiles, projectFingerprint, readMarkedLines, runProject, testContractText, type DeclaredTest, type ProjectFile } from "./code-tests.ts";
import { getFind, recordRequest } from "./finder-state.ts";
import { LANGUAGES, indexName, isLibraryName, languageById, normalizeLibraryName, requireLanguage, type Language, type LanguageId } from "./languages.ts";
import { containersOfSubject, type PinnedLibrary } from "./store.ts";

/** The tool's name; the model sees `mcp__ottos__run_code`. */
export const RUN_CODE_TOOL = "run_code";

// ---- Is the tool offered? --------------------------------------------------------------------

/** One language the subject can run code in now: its ready checking container. */
export interface OfferedLanguage {
  language: LanguageId;
  /** The checking container's name in Docker's store. */
  image: string;
  /** The container's base image, such as "python:3.13-slim". */
  base: string;
  /** The libraries it has, each pinned to one release. */
  libraries: PinnedLibrary[];
}

/** What a call needs to offer the tool for one subject: the running engine and a ready checking container for each language. */
export interface CodeOffer {
  docker: DockerCli;
  /** At least one; in the table's order. */
  languages: OfferedLanguage[];
}

/** An offer made from the study record alone: Docker is looked at, and started if need be, only when the model first asks to run code. */
export interface LaterOffer {
  /** The subject's recorded checking containers, one for each language, not yet looked for in Docker. */
  languages: OfferedLanguage[];
  /** Docker made ready for them, once for the call: the offer, or why code cannot be run, in words. Never throws. */
  connect(): Promise<CodeOffer | string>;
}

/**
 * Decides, once before a call starts, whether the call gets the code tool. A call layer's `deps` carries one;
 * without it (or when it says no) the call goes exactly as it did before the tool existed.
 */
export interface CodeChecking {
  /**
   * The offer for this subject, or null when the engine is not running or the subject has no ready container. Never throws.
   * `job` is the call's job, for the log line that says why a subject with a container got no tool.
   */
  offerFor(subject: string, job?: JobName): Promise<CodeOffer | null>;
  /** The offer from the study record alone, or null when the subject has no recorded checking container. Optional: without it, `offerFor` is used. */
  laterOfferFor?(subject: string, job?: JobName): Promise<LaterOffer | null>;
  /** Called after a writer's request for a library has been recorded, so the app can look it up (RD-61). Optional: without it the request waits for the next start. */
  libraryAsked?(): void;
  /** Whether Docker's program is there and its engine answers, for the code box to say why it cannot run (PD-26). Optional: without it the answer is "running". */
  engine?(): Promise<"missing" | "stopped" | "running">;
}

/**
 * The real decision: the subject has a recorded checking container, Docker's engine answers, and the container is
 * still in Docker's store (the user may have removed it by hand). With no recorded container Docker is not asked.
 * Each language is offered separately: a language whose container is gone is left out, and the others stay.
 * `ensureDocker` looks at Docker and starts Docker Desktop first when it is installed but not running (the app passes the
 * starter's); without it the engine is only looked at. An engine that Docker Desktop's Resource Saver has put to sleep is
 * waited for, and woken before the offer is made (`lookAtImage`, `wakeEngine`; `wake` is for tests). A subject that has a checking
 * container but gets no tool is logged with the reason (event `code_tool_left_out`), since the call then goes on without it.
 */
export function dockerCodeChecking(
  db: StudyDb,
  runner: CommandRunner = spawnRunner,
  libraryAsked?: () => void,
  ensureDocker: () => Promise<DockerState> = () => findDocker(runner),
  wake: EngineWait = {},
): CodeChecking {
  // For each language, the subject's current container first (the tool finder records it); the others newest first, for a subject with none recorded.
  const candidatesOf = (subject: string) => {
    const current = new Set(Object.values(getFind(db, subject)?.references ?? {}));
    return containersOfSubject(db, subject)
      .filter((c) => c.kind === "checking" && c.recipe !== null)
      .reverse()
      .sort((a, b) => Number(current.has(b.reference)) - Number(current.has(a.reference)));
  };
  /** The offer for a subject, or why there is none: "" when the subject has no checking container, which is not logged. */
  const connect = async (subject: string, job: JobName | undefined): Promise<CodeOffer | string> => {
    const leftOut = (why: string): string => {
      try {
        logEvent(db, "code_tool_left_out", { subject, ...(job === undefined ? {} : { job }), why });
      } catch {
        // The log line is a help to find out later; the call goes on without the tool either way.
      }
      return why;
    };
    try {
      const candidates = candidatesOf(subject);
      if (candidates.length === 0) return "";
      const state = await ensureDocker();
      const docker = dockerCliOf(runner, state);
      if (docker === null) return leftOut(state.kind === "missing" ? "Docker is not installed" : "Docker's engine is not running");
      const looks: ImageLook[] = [];
      const offered = await Promise.all(
        LANGUAGES.map(async (language): Promise<OfferedLanguage | null> => {
          for (const c of candidates.filter((x) => x.language === language.id)) {
            if (c.recipe === null || !isImageReference(c.reference)) continue;
            const look = await lookAtImage(docker, c.reference, wake);
            looks.push(look);
            if (look.kind === "present") return { language: language.id, image: c.reference, base: c.recipe.base, libraries: c.recipe.libraries };
          }
          return null;
        }),
      );
      const languages = offered.filter((o): o is OfferedLanguage => o !== null);
      if (languages.length > 0) {
        // Docker Desktop may answer the looks above from its own memory while its engine sleeps; the runs need it awake.
        await wakeEngine(docker, languages[0]!.image);
        return { docker, languages };
      }
      const unknown = looks.find((l): l is Extract<ImageLook, { kind: "unknown" }> => l.kind === "unknown");
      return leftOut(unknown !== undefined ? unknown.said : "the code box's image is no longer in Docker");
    } catch (e) {
      // The tool is a help, never a need: a failure to find out means the writer writes without it.
      return leftOut(`the look at Docker failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  return {
    ...(libraryAsked === undefined ? {} : { libraryAsked }),
    async engine() {
      return (await ensureDocker()).kind;
    },
    async offerFor(subject, job) {
      const got = await connect(subject, job);
      return typeof got === "string" ? null : got;
    },
    async laterOfferFor(subject, job) {
      const languages = LANGUAGES.flatMap((language): OfferedLanguage[] => {
        const c = candidatesOf(subject).find((x) => x.language === language.id && x.recipe !== null && isImageReference(x.reference));
        return c === undefined || c.recipe === null ? [] : [{ language: language.id, image: c.reference, base: c.recipe.base, libraries: c.recipe.libraries }];
      });
      if (languages.length === 0) return null;
      let pending: Promise<CodeOffer | string> | null = null;
      return { languages, connect: () => (pending ??= connect(subject, job).then((got) => (got === "" ? "this subject has no checking container" : got))) };
    },
  };
}

// ---- The runs of one call -----------------------------------------------------------------------

/** Whether a run counts as having worked: the code finished with exit code 0, in time, and none of its output was cut. */
export function ranCleanly(r: Pick<SealedRunResult, "exitCode" | "timedOut" | "outputCut" | "startError">): boolean {
  return r.startError === null && !r.timedOut && !r.outputCut && r.exitCode === 0;
}

/** The runs one call made, so a claim of "checked by running code" can be tested against them. */
export class CodeRuns {
  /** Runs started. */
  attempted = 0;
  /** Runs that finished cleanly (`ranCleanly`). */
  succeeded = 0;
  /** The last non-empty line each clean run printed, in order, so the item writer's key can be matched to what its code printed. */
  readonly lastLines: string[] = [];
  /** Forgets every run, for a new call that shares the tool (a run of an earlier call is no evidence for the next one). */
  clear(): void {
    this.attempted = 0;
    this.succeeded = 0;
    this.lastLines.length = 0;
  }
}

/** The last line of printed text that is not blank, trimmed; "" when nothing was printed. */
export function lastPrintedLine(stdout: string): string {
  return stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "").at(-1) ?? "";
}

/** What the output shape says about the "checked" flag of a worked-out source; it is in the shape only in a call that has the tool. */
export const CHECKED_FIELD_HELP =
  'Set to true only when you worked this out by running code with run_code in this call and that run finished without an error. Otherwise leave it out. Code checks it against the runs of this call and refuses it when no run finished cleanly.';

/** The problem with a "checked" claim at `path`, or null when it may stand: some run in this call finished cleanly. */
export function checkedClaimProblem(runs: CodeRuns | undefined, path: string): string | null {
  if (runs !== undefined && runs.succeeded > 0) return null;
  const why = runs === undefined || runs.attempted === 0 ? "you did not run any code in this call" : "none of the code you ran in this call finished without an error";
  return `${path}: the working is marked "checked", but ${why}. Run it with ${RUN_CODE_TOOL} first, or leave "checked" out.`;
}

// ---- What the model reads of a run --------------------------------------------------------------------

const KIB = 1024;

function section(title: string, text: string): string {
  return text.trim() === "" ? "" : `\n${title}\n${text.replace(/\s+$/, "")}\n`;
}

/** The reply to the model for one run: plainly what happened, what was printed, and whether it timed out (after `timeLimitMs`, the language's own limit) or was cut. */
export function runReply(r: SealedRunResult, timeLimitMs: number): AppToolReply {
  if (r.startError !== null) {
    return { isError: true, text: `The code could not be run (${r.startError}). Nothing ran, and no code can be run in this call. Go on without this tool.` };
  }
  const printed = section("What it printed:", r.stdout);
  const errors = section("Error output:", r.stderr);
  const cut = r.outputCut
    ? `\nSome output was cut: only the first ${RUN_OUTPUT_LIMIT_BYTES / KIB} KB of each of the printed text and the error text is kept. This run does not count as checked. Print less and run it again.\n`
    : "";
  if (r.timedOut) {
    return { isError: true, text: `The run took longer than ${timeLimitMs / 1000} seconds and was stopped (timed out). Make the code shorter or its input smaller.${printed}${errors}${cut}` };
  }
  if (r.exitCode !== 0) {
    return { isError: true, text: `The code failed (exit code ${r.exitCode ?? "none"}).${errors}${printed}${cut}` };
  }
  const header = r.stdout.trim() === "" ? "The code ran and finished (exit code 0), but it printed nothing. Only printed text comes back; print the result." : "The code ran and finished (exit code 0).";
  return { isError: r.outputCut, text: `${header}${printed}${section("Error output (the code still finished):", r.stderr)}${cut}` };
}

// ---- The tool ------------------------------------------------------------------------------------

export interface CodeToolContext {
  db: StudyDb;
  clock?: Clock;
  /** The job that is calling, for the log. */
  job: JobName;
  subject: string;
}

/** The offered languages as a Zod choice: the `language` field of both tools. */
function languageChoice(offer: Pick<CodeOffer, "languages">, what: string): z.ZodEnum<Record<string, string>> {
  const ids = offer.languages.map((o) => o.language);
  return z.enum(ids as [string, ...string[]]).describe(`${what} One of: ${offer.languages.map((o) => `${o.language} (${requireLanguage(o.language).name})`).join(", ")}.`);
}

/**
 * The `run_code` tool for one call: each run is sealed, noted in `runs`, and logged (no code and no output, only its measures). With a
 * later offer, Docker is made ready at the first run; when it cannot be, the run is refused in words and the call goes on without it.
 */
export function makeRunCodeTool(offer: CodeOffer | LaterOffer, ctx: CodeToolContext, runs: CodeRuns): AppTool {
  const names = offer.languages.map((o) => requireLanguage(o.language).name).join(", ");
  return defineAppTool({
    name: RUN_CODE_TOOL,
    description: `Runs a short piece of code in a sealed box (no internet, none of the user's files; each language's box ends the run after a short time, given in the instructions) and gives back what it printed, any error text and the exit code. The languages ready now: ${names}. Use it only to work out or check an answer. Print the result.`,
    fields: {
      language: languageChoice(offer, "The language the code is written in."),
      code: z.string().describe("The code to run, a whole program in that language. Keep it short, and print what you want to see."),
    },
    run: async ({ language: id, code }) => {
      const language = languageById(id);
      if (!offer.languages.some((o) => o.language === id) || language === null) return { isError: true, text: `No ${id} box is ready for this subject. Use one of: ${names}.` };
      if (code.trim() === "") return { isError: true, text: `No code was given. Give the ${language.name} code to run.` };
      const ready = "connect" in offer ? await offer.connect() : offer;
      if (typeof ready === "string") return { isError: true, text: `Code cannot be run now (${ready}). Nothing ran, and no code can be run in this call. Go on without this tool.` };
      const offered = ready.languages.find((o) => o.language === id);
      if (offered === undefined) return { isError: true, text: `The ${language.name} box is no longer in Docker, so nothing ran. Use another language or go on without this tool.` };
      runs.attempted += 1;
      const result = await runSealed(ready.docker, { image: offered.image, code, language });
      const clean = ranCleanly(result);
      if (clean) {
        runs.succeeded += 1;
        runs.lastLines.push(lastPrintedLine(result.stdout));
      }
      logEvent(
        ctx.db,
        "code_run",
        {
          job: ctx.job,
          subject: ctx.subject,
          language: language.id,
          image: offered.image,
          durationMs: result.durationMs,
          exitCode: result.exitCode,
          timedOut: result.timedOut,
          outputCut: result.outputCut,
          startFailed: result.startError !== null,
          clean,
          outputBytes: Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr),
          containerLeftBehind: result.containerLeftBehind,
        },
        ctx.clock ?? systemClock,
      );
      return runReply(result, language.timeLimitMs);
    },
  });
}

// ---- Asking for a missing library -------------------------------------------------------------------------

/** The tool's name; the model sees `mcp__ottos__ask_for_library`. */
export const ASK_FOR_LIBRARY_TOOL = "ask_for_library";

/**
 * The tool a writer calls when a library it needs is not in the box (RD-61). It only records the request and never
 * fails the call: the library is not in the box in this call, and the learner is asked later on the course's card.
 * Only a language with a library index (PyPI, npm) can have one added; a request for another language is answered
 * plainly and is not recorded.
 */
export function makeAskForLibraryTool(offer: Pick<CodeOffer, "languages">, ctx: CodeToolContext, onAsked?: () => void): AppTool {
  const withIndex = offer.languages.map((o) => requireLanguage(o.language)).filter((l) => l.index !== null);
  const sources = withIndex.length === 0 ? "none of the ready languages has a library index yet" : withIndex.map((l) => `${l.name}: ${indexName(l)}`).join("; ");
  return defineAppTool({
    name: ASK_FOR_LIBRARY_TOOL,
    description: `Asks for a library that is not in the box. Nothing is added now and this call goes on without it; the learner is asked later whether to add it. Give the language, the library's name in its index (${sources}) and one plain line on why it would help. Only languages with a library index can have libraries added.`,
    fields: {
      language: languageChoice(offer, "The language the library is for."),
      name: z.string().describe("The library's name in the language's index, such as sympy on PyPI or lodash on npm."),
      why: z.string().describe("One plain line to the learner on why this subject could use it."),
    },
    run: async ({ language: id, name, why }) => {
      const offered = offer.languages.find((o) => o.language === id);
      const language = languageById(id);
      if (offered === undefined || language === null) return { text: `No ${id} box is ready for this subject, so nothing was recorded. Go on without it.` };
      if (language.index === null) return { text: `The app cannot add libraries for ${language.name} yet, so nothing was recorded. Only ${language.name}'s own standard library is in the box. Go on without it.` };
      const asked = name.trim();
      if (!isLibraryName(language, asked) || why.trim() === "") return { text: `That request was not understood, so nothing was recorded. Give the library's name on ${indexName(language)} and one plain line on why. Go on without it.` };
      if (offered.libraries.some((l) => normalizeLibraryName(language, l.name) === normalizeLibraryName(language, asked))) return { text: `${asked} is already in the ${language.name} box. You can use it.` };
      // A library asked for before (shown, added, turned down or not found) is not recorded again, so it is never shown twice.
      if (recordRequest(ctx.db, { subject: ctx.subject, language: language.id, name: asked, why: why.trim(), job: ctx.job }, ctx.clock ?? systemClock)) {
        logEvent(ctx.db, "library_requested", { job: ctx.job, subject: ctx.subject, language: language.id, name: asked }, ctx.clock ?? systemClock);
        onAsked?.();
      }
      return { text: `Noted. ${asked} is not in the ${language.name} box in this call, so go on without it. The learner may add it later.` };
    },
  });
}

// ---- The writers' rules ----------------------------------------------------------------------------------

/** One ready language as the rules describe it: its name and image, how to write the code, its time, and its libraries. */
function languageRule(offered: OfferedLanguage): string {
  const language: Language = requireLanguage(offered.language);
  const libraries =
    language.index === null
      ? `Its own standard library only; the app cannot add libraries for ${language.name} yet.`
      : offered.libraries.length === 0
        ? `Its standard library, and no extra libraries.`
        : `Its standard library, and these libraries (from ${indexName(language)}): ${offered.libraries.map((l) => `${l.name} ${l.version}`).join(", ")}.`;
  const compiled = language.compiles ? " The code is compiled first, so a compile error comes back as a failed run with the compiler's message; read it and fix the code." : "";
  return `- ${language.id} (${language.name}), a sealed box built on ${offered.base}. ${language.hint} ${libraries}${compiled} It ends after ${language.timeLimitMs / 1000} seconds.`;
}

/**
 * The passage added to a writer's instructions when it has the tool, in the project's plain style. Without the tool, nothing is added. The
 * Practice item writer's basis rules say when it must run code and its items have no "checked" field, so its passage says so instead.
 */
export function codeToolRules(offer: Pick<CodeOffer, "languages">, job?: JobName): string {
  const practice = job === "practice_writer";
  const judge = job === "practice_judge";
  const python = offer.languages.some((o) => o.language === "python");
  const sql = python
    ? "SQL has no box of its own: to check SQL, run it in Python with the built-in sqlite3 module (an in-memory database, `sqlite3.connect(\":memory:\")`)."
    : "SQL has no box of its own, and no Python box is ready for this subject, so SQL cannot be run here.";
  return `## Running code (you have this tool in this call)
You have a tool, ${RUN_CODE_TOOL}, that runs a short piece of code and gives you back what it printed. You may use it to work out an answer or to check one. ${practice ? "The basis rules above say when you must use it." : judge ? "Use it only when a run would make you sure of something you are not sure of, such as whether two expressions are equal or what a quantity is in another unit. Most verdicts need no run. The first run may take a minute while the box starts." : "Use it only when you choose to: no check requires it, and a lesson or question written without it is just as good."}
- Give the language each time you call it. These languages are ready for this subject (the code is a whole program, and each box has no internet and none of the user's files):
${offer.languages.map(languageRule).join("\n")}
- ${sql}
- Keep the code short. Only what it prints comes back, so print the result.
- ${practice ? "A run can fail, or time out. Read the error and fix the code. A run that failed is no basis for a key." : "A run can fail, or time out, or code may not be runnable in this call. You read the reply and may fix the code or go on without the tool; nothing else happens."}
- When a library you need is not in a box, you may call ${ASK_FOR_LIBRARY_TOOL} with the language, the library's name in that language's index and one plain line on why. It adds nothing now: the library is still missing in this call, so go on without it. It works only for a language that has a library index; for any other it answers that the app cannot add libraries yet. The learner decides later whether to add it, so ask only for a library that would really help this subject.
${practice || judge ? "" : `- Say that a working was checked only when it was. When a line's source is "computed" and you ran that working with ${RUN_CODE_TOOL} and the run finished without an error, set "checked" to true in that source. Never set it for working you did not run, or whose run failed. Code compares it with the runs of this call and refuses a "checked" with no clean run behind it.\n`}`;
}

// ---- Running a code box item's tests (the item writer, PD-18, PD-26) ---------------------------------------------------

/** The tool's name; the item writer sees `mcp__ottos__run_tests`. */
export const RUN_TESTS_TOOL = "run_tests";

/** One run of the tests the item writer made in a call: what it was given, and which tests reported and passed. */
export interface RecordedTestRun {
  /** `projectFingerprint` of the language, the reference solution, the test program and the data files. */
  fingerprint: string;
  /** Every id the test program reported, in order. */
  reported: string[];
  /** The ids that reported `pass`. */
  passed: string[];
  /** The ids the test program reported more than once. */
  repeated: string[];
  /** The run ended by itself and normally (exit code 0, as the test contract asks): not stopped at the time limit, its output not cut. */
  clean: boolean;
}

/** The test runs of one call, so the finished item can be matched to a run that really passed (see `referenceRunProblems`). */
export class TestRuns {
  attempted = 0;
  readonly runs: RecordedTestRun[] = [];
  /** Forgets every run, for a new call that shares the tool. */
  clear(): void {
    this.attempted = 0;
    this.runs.length = 0;
  }
}

/**
 * The problems with a code box item's claim that its reference solution passed every test: a clean run of exactly these files in this call
 * reported exactly the declared tests, and every one passed. The writer's tool is the only way to such a run, so a basis of "tests_passed"
 * cannot stand on a program the app did not run.
 */
export function referenceRunProblems(runs: TestRuns | undefined, language: Language, solution: string, testProgram: string, dataFiles: readonly ProjectFile[], declared: readonly DeclaredTest[]): string[] {
  const how = `Run the reference solution through the test program with ${RUN_TESTS_TOOL} (the same files you give in "code"), and fix the tests or the solution until every test passes.`;
  if (runs === undefined || runs.attempted === 0) return [`basis: the basis is "tests_passed", but you did not run any code in this call. ${how}`];
  const same = runs.runs.filter((r) => r.fingerprint === projectFingerprint(language, solution, testProgram, dataFiles));
  const last = same[same.length - 1];
  if (last === undefined) return [`basis: the reference solution, the test program or the data files you give are not the ones you ran with ${RUN_TESTS_TOOL}. ${how}`];
  if (!last.clean) return [`basis: the last run of these files was stopped, ended with an error or had its output cut, so it does not count. The test program ends normally after the last test, whether tests passed or failed. ${how}`];
  const ids = declared.map((t) => t.id);
  const extra = last.reported.filter((id) => !ids.includes(id));
  const absent = ids.filter((id) => !last.reported.includes(id));
  const failed = ids.filter((id) => last.reported.includes(id) && !last.passed.includes(id));
  const problems: string[] = [];
  if (absent.length > 0) problems.push(`The test program did not report ${absent.join(", ")}, but the item declares ${absent.length === 1 ? "that test" : "those tests"} (exampleTests are e1, e2, ... and hiddenTests are h1, h2, ..., in order).`);
  if (extra.length > 0) problems.push(`The test program reported ${extra.join(", ")}, which the item does not declare.`);
  if (failed.length > 0) problems.push(`${failed.join(", ")} did not pass on the reference solution.`);
  if (last.repeated.length > 0) problems.push(`The test program reported ${last.repeated.join(", ")} more than once; it prints exactly one marked line for each test.`);
  return problems.length === 0 ? [] : [`basis: ${problems.join(" ")} ${how}`];
}

/**
 * What the writer reads of one run of the tests: the line of each test the program reported, what else was printed, and the error text. A
 * run counts as passing only as the finished item's check counts it (`referenceRunProblems`): every reported test passed, each once, and
 * the program ended normally with nothing cut, so the writer learns of a fault now rather than when it hands the item in.
 */
function testsReply(language: Language, run: SealedRunResult): AppToolReply {
  const { reported, repeated, userOutput } = readMarkedLines(run.stdout);
  const lines = [...reported].map(([id, r]) => (r.passed ? `${id} pass` : `${id} FAIL: expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.got)}`));
  const failed = [...reported.values()].some((r) => !r.passed);
  const exitedBadly = !run.timedOut && run.exitCode !== 0;
  const stopped = run.timedOut ? `The run took longer than ${CODE_TESTS_TIME_LIMIT_MS / 1000} seconds and was stopped (timed out).\n` : "";
  const exited = exitedBadly ? `The test program ended with exit code ${run.exitCode ?? "none"}, so this run does not count. It ends normally after the last test, whether tests passed or failed.\n` : "";
  const twice = repeated.length > 0 ? `${repeated.join(", ")} ${repeated.length === 1 ? "was" : "were"} reported more than once, so this run does not count. Print exactly one marked line for each test.\n` : "";
  const none = reported.size === 0 ? "No test reported a result. The program stopped before the tests ran, or it does not print the marked lines.\n" : "";
  const bad = reported.size === 0 || failed || run.timedOut || run.outputCut || exitedBadly || repeated.length > 0;
  const head = !bad ? `The test program reported ${reported.size} ${reported.size === 1 ? "test" : "tests"}, and every one passed.\n` : "";
  const cut = run.outputCut ? `\nSome output was cut: only the first ${RUN_OUTPUT_LIMIT_BYTES / KIB} KB of each stream is kept, so this run does not count. Print less.\n` : "";
  return {
    isError: bad,
    text: `${head}${stopped}${exited}${twice}${none}${lines.join("\n")}${section("What else was printed:", userOutput)}${section("Error output:", run.stderr)}${cut}`,
  };
}

const dataFileSchema = z.object({ name: z.string(), content: z.string() });

/**
 * The item writer's tool for a code box item: it writes the reference solution, the test program and the data files into the sealed box,
 * runs every test (the example tests, then the hidden ones), and tells the writer which passed. Each run is noted in `runs`; the finished item is
 * matched to a run by `referenceRunProblems`.
 */
export function makeRunTestsTool(offer: CodeOffer, ctx: CodeToolContext, runs: TestRuns): AppTool {
  return defineAppTool({
    name: RUN_TESTS_TOOL,
    description: `Runs the reference solution of a code box item through its test program in a sealed box (no internet, none of the user's files) with every test, the example tests and then the hidden ones, and tells you which tests passed. Use it to check your test program before you give the item. The item is kept only when its last run of exactly these files passed every test.`,
    fields: {
      language: languageChoice(offer, "The code box's language."),
      solution: z.string().describe("The reference solution as the user's file: the whole file, with the functions the user must write, as the user would write them."),
      testProgram: z.string().describe("The test program, the whole file."),
      dataFiles: z.array(dataFileSchema).describe("The data files the tests read, each with its name and contents; an empty list when there are none."),
    },
    run: async ({ language: id, solution, testProgram, dataFiles }) => {
      const offered = offer.languages.find((o) => o.language === id);
      const language = languageById(id);
      if (offered === undefined || language === null) return { isError: true, text: `No ${id} box is ready for this subject. Use one of: ${offer.languages.map((o) => o.language).join(", ")}.` };
      if (solution.trim() === "" || testProgram.trim() === "") return { isError: true, text: "Give both the reference solution and the test program." };
      for (const f of dataFiles) {
        const bad = dataFileProblem(language, f.name);
        if (bad !== null) return { isError: true, text: bad };
      }
      if (new Set(dataFiles.map((f) => f.name)).size !== dataFiles.length) return { isError: true, text: "Two data files have the same name." };
      runs.attempted += 1;
      const run = await runProject(offer.docker, { image: offered.image, language, files: projectFiles(language, solution, testProgram, dataFiles), scope: "all" });
      if (dockerFailed(run)) return { isError: true, text: `The tests could not be run (${run.startError ?? (run.stderr.trim().split("\n")[0] || "Docker failed")}). Nothing ran, and no code can be run in this call. Go on without this tool.` };
      const { reported, repeated } = readMarkedLines(run.stdout);
      const clean = !run.timedOut && !run.outputCut && run.exitCode === 0;
      runs.runs.push({
        fingerprint: projectFingerprint(language, solution, testProgram, dataFiles),
        reported: [...reported.keys()],
        passed: [...reported].filter(([, r]) => r.passed).map(([key]) => key),
        repeated,
        clean,
      });
      logEvent(
        ctx.db,
        "code_run",
        {
          job: ctx.job,
          subject: ctx.subject,
          language: language.id,
          image: offered.image,
          project: true,
          durationMs: run.durationMs,
          exitCode: run.exitCode,
          timedOut: run.timedOut,
          outputCut: run.outputCut,
          startFailed: false,
          clean,
          outputBytes: Buffer.byteLength(run.stdout) + Buffer.byteLength(run.stderr),
          containerLeftBehind: run.containerLeftBehind,
        },
        ctx.clock ?? systemClock,
      );
      return testsReply(language, run);
    },
  });
}

/** The writer's passage about the tests tool, added to its instructions for a code box item. */
export function testToolRules(offer: Pick<CodeOffer, "languages">, language: Language | null): string {
  return `## Running the tests of a code box item (you have this tool in this call)
You also have ${RUN_TESTS_TOOL}. Give it the language, the reference solution as the user's file, the test program and the data files; it runs every test in a sealed box and says which passed (ready: ${offer.languages.map((o) => o.language).join(", ")}). Run your item through it, read what comes back, and fix the test program or the solution until every test passes. The item is kept only when its last run of exactly the files you give in "code" passed every test, and a test program that fails its own reference is sent back.
${language === null ? "" : `\nThe code box's contract for ${language.name}:\n${testContractText(language)}\n`}`;
}

/** What a writer gets when the tool is offered. */
export interface OpenedCodeTool {
  tool: AppTool;
  /** Every tool the call gets: `run_code`, the one that asks for a missing library, and for a code box item the one that runs its tests. */
  tools: AppTool[];
  runs: CodeRuns;
  /** The runs of the tests tool; present only when it was asked for. */
  tests: TestRuns | undefined;
  /** The ids of the languages the subject has a ready container for. */
  languages: LanguageId[];
  /** The passage to add to the writer's instructions. */
  rules: string;
}

/** A writer's instructions with the code tool's passage after them when the call has the tool; unchanged, to the letter, when it has none. */
export function withCodeRules(system: string, code: OpenedCodeTool | null): string {
  return code === null ? system : `${system}\n${code.rules}`;
}

/**
 * The courses whose checking tools a task may use: Practice's own course, or every course that holds the task's notes, the course that
 * places a note first ahead (the user, 2026-12-19: what is known belongs to the note, and a course only says what it asks). A `lib-` note
 * held by no course has none.
 */
function checkingCourses(db: StudyDb, task: string | readonly string[] | { courses: readonly string[] }): string[] {
  if (typeof task === "string") return task === "" ? [] : [task];
  if ("courses" in task) return [...new Set(task.courses)];
  const courses = new Set<string>();
  for (const noteId of task) {
    const lenses = lensesOf(db, noteId).map((l) => l.subject);
    const prefix = noteId.slice(0, noteId.indexOf("-"));
    for (const subject of lenses.length > 0 || prefix === "lib" ? lenses : [prefix]) courses.add(subject);
  }
  return [...courses];
}

/** One tool over several courses' boxes: each language goes to the course that offered it, which runs it with its own libraries and log. */
function byLanguage(tools: ReadonlyMap<LanguageId, AppTool>, languages: OfferedLanguage[]): AppTool {
  const first = tools.values().next().value!;
  return {
    ...first,
    fields: { ...first.fields, language: languageChoice({ languages }, "The language of the code.") },
    async run(input) {
      const tool = tools.get(input["language"] as LanguageId);
      return tool === undefined ? { isError: true, text: "No box is ready for that language. Go on without this tool." } : tool.run(input);
    },
  };
}

export async function openCodeTool(
  deps: { db: StudyDb; clock?: Clock; codeChecking?: CodeChecking },
  /** Practice's course, or the notes a lesson, question or re-teach is about. */
  task: string | readonly string[] | { courses: readonly string[] },
  job: JobName,
  /** `language` limits the box to the item's code language; `tests` also gives the item writer the tool that runs its tests; `later`
   * offers the tool from the study record alone and makes Docker ready only at the first run (`LaterOffer`). */
  options: { language?: string | null; tests?: boolean; later?: boolean } = {},
): Promise<OpenedCodeTool | null> {
  const checking = deps.codeChecking;
  if (checking === undefined) return null;
  const offers: { subject: string; offer: CodeOffer | LaterOffer }[] = [];
  for (const subject of checkingCourses(deps.db, task)) {
    const offer = options.later && checking.laterOfferFor !== undefined ? await checking.laterOfferFor(subject, job) : await checking.offerFor(subject, job);
    if (offer !== null) offers.push({ subject, offer });
  }
  // Each language once, from the first course that offers it.
  const owner = new Map<LanguageId, { subject: string; offer: CodeOffer | LaterOffer; language: OfferedLanguage }>();
  for (const o of offers) for (const l of o.offer.languages) if (!owner.has(l.language) && (options.language == null || l.language === options.language)) owner.set(l.language, { ...o, language: l });
  if (owner.size === 0) return null;
  const runs = new CodeRuns();
  const context = (subject: string): CodeToolContext => ({ db: deps.db, ...(deps.clock === undefined ? {} : { clock: deps.clock }), job, subject });
  const languages = [...owner.values()].map((o) => o.language);
  const make = (build: (offer: CodeOffer | LaterOffer, ctx: CodeToolContext) => AppTool): AppTool => {
    const bySubject = new Map(offers.flatMap((o) => {
      const own = o.offer.languages.filter((l) => owner.get(l.language)?.subject === o.subject);
      return own.length === 0 ? [] : [[o.subject, build({ ...o.offer, languages: own }, context(o.subject))] as const];
    }));
    return bySubject.size === 1 ? bySubject.values().next().value! : byLanguage(new Map([...owner].map(([id, o]) => [id, bySubject.get(o.subject)!])), languages);
  };
  const tool = make((offer, ctx) => makeRunCodeTool(offer, ctx, runs));
  const tools = [tool, make((offer, ctx) => makeAskForLibraryTool(offer, ctx, checking.libraryAsked?.bind(checking)))];
  let rules = codeToolRules({ languages }, job);
  let tests: TestRuns | undefined;
  const first = [...owner.values()][0]!;
  if (options.tests && options.language != null && "docker" in first.offer) {
    tests = new TestRuns();
    tools.push(makeRunTestsTool(first.offer, context(first.subject), tests));
    rules += `\n${testToolRules(first.offer, languageById(options.language))}`;
  }
  return { tool, tools, runs, tests, languages: languages.map((o) => o.language), rules };
}
