// The languages the code tool can run (RD-64): one row for each, with its official Docker Hub image, how a piece of code is
// run in it, where its libraries come from (if the app supports a library index for it), and its own run time guard.
// Adding a language is one more row here; nothing else in the container code names a language.
//
// SQL has no row of its own: it is checked by running it through Python's built-in `sqlite3` module (see `codeToolRules`).
import { isNpmName, isPypiName, normalizePypiName } from "./names.ts";

export type LanguageId = "python" | "javascript" | "java" | "c" | "cpp" | "go" | "rust" | "r" | "ruby" | "bash";

/** Where a language's libraries come from: PyPI for Python, npm for JavaScript and TypeScript. */
export type LibraryIndex = "pypi" | "npm";

/** How a piece of code is run inside a checking container. */
export type RunSteps =
  /** The program reads the code from standard input. */
  | { how: "stdin"; command: readonly string[] }
  /**
   * The code is first written to /work/<file> (the scratch space only these languages get), then `steps` run it: a
   * shell line that compiles when the language compiles, and `exec`s the program. `steps` is fixed text; nothing a model
   * writes is ever part of it.
   */
  | { how: "file"; file: string; steps: string };

/**
 * How the user's file and a test program run together in the code box (PD-26). Both files are written to /work, and the test program
 * loads the user's file, so the user's code is never pasted into another program. `steps` is fixed text run in /work: it builds the
 * two together when the language builds, then runs the test program with `"$1"` (the scope, `examples` or `all`) as its one argument.
 * Nothing a model writes is ever part of it.
 */
export interface ProjectRun {
  /** The file the user's code is saved as. */
  userFile: string;
  /** The file the test program is saved as. */
  testFile: string;
  steps: string;
  /** One line for the item writer: how the test program loads the user's file. */
  loads: string;
  /** Names a data file may not have, because the toolchain writes them in /work. */
  reserved: readonly string[];
}

export interface Language {
  id: LanguageId;
  /** The plain name shown to the learner and the writers. */
  name: string;
  /** The official Docker Hub image, with the tag used when the finder names none that exists. */
  image: string;
  /** Which base images the finder may name for this language (a tag of the same official image). */
  basePattern: RegExp;
  /** The library index, or null when the app can only run the language's own standard library. */
  index: LibraryIndex | null;
  run: RunSteps;
  /** How the user's code and a test program run together (the code box). */
  project: ProjectRun;
  /** True when the code is compiled before it runs; a compile error is an ordinary failed run the model reads. */
  compiles: boolean;
  /** Environment variables the toolchain needs to work with a read-only root (a place to write its caches, for example). */
  env: Readonly<Record<string, string>>;
  /**
   * A shell line run once while the checking container is built, for work every run would otherwise repeat. Fixed text;
   * nothing a model writes is ever part of it.
   */
  prepare?: string;
  /** One line telling a writer how to write a piece of code for this language. */
  hint: string;
  /**
   * How long a run may take in all, from asking Docker to start the container until it ends, then the container is killed.
   * A guard against a broken run, not a limit on what the user gets.
   */
  timeLimitMs: number;
  /** True when `timeLimitMs` was set from measured runs of this language's own image. */
  timeMeasured: boolean;
}

/**
 * What the sealed run needs to know of what it runs: how the text on standard input is run, the environment, and the time
 * guard. A language has these; so has a run that is not a language of the code tool (a figure's TeX, figures/compile.ts).
 */
export type RunKind = Pick<Language, "run" | "env" | "timeLimitMs">;

/** The scratch space's path: the code of a "file" language is written here, compiled here and run from here. */
export const SCRATCH_DIR = "/work";

/** A scratch-space language needs a home and a temporary folder where it may write and run programs: /tmp may not run them. */
const SCRATCH_ENV = { HOME: SCRATCH_DIR, TMPDIR: SCRATCH_DIR } as const;

const file = (name: string, steps: string): RunSteps => ({ how: "file", file: name, steps });

/** Go's build cache, filled with the whole standard library when the checking container is built. */
const GO_CACHE = "/opt/otto/go-cache";

export const LANGUAGES: readonly Language[] = [
  {
    id: "python",
    name: "Python",
    image: "python:3.13-slim",
    basePattern: /^python:\d+\.\d+(?:\.\d+)?-slim$/,
    index: "pypi",
    // -u keeps output unbuffered, so a killed run still shows what it printed.
    run: { how: "stdin", command: ["python", "-u", "-"] },
    project: {
      userFile: "solution.py",
      testFile: "run_tests.py",
      steps: `exec python -u ${SCRATCH_DIR}/run_tests.py "$1"`,
      loads: "Start with `import solution` and call the user's functions as `solution.name(...)`; the user's file is solution.py, in the same folder.",
      reserved: [],
    },
    compiles: false,
    env: {
      HOME: "/tmp",
      PYTHONUNBUFFERED: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      // The number libraries start one thread for each processor they see; one keeps the process count down.
      OMP_NUM_THREADS: "1",
      OPENBLAS_NUM_THREADS: "1",
      MPLCONFIGDIR: "/tmp",
    },
    hint: "A script that prints its result. Python's standard library is there.",
    // About 15 times the slowest measured check (1.3 s, start-up included; python:3.13-slim, standard library only,
    // 2026-11-30). An endless loop was stopped at 20.0 s and its container removed the same day.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "javascript",
    name: "JavaScript and TypeScript",
    image: "node:24-slim",
    basePattern: /^node:\d+(?:\.\d+){0,2}-slim$/,
    index: "npm",
    // Node strips the types itself, so one .ts file runs both plain JavaScript and TypeScript. Both `import` and `require` work.
    run: file("main.ts", `exec node --disable-warning=ExperimentalWarning ${SCRATCH_DIR}/main.ts`),
    project: {
      userFile: "solution.ts",
      testFile: "run_tests.ts",
      steps: `exec node --disable-warning=ExperimentalWarning ${SCRATCH_DIR}/run_tests.ts "$1"`,
      loads: "Start with `const solution = require(\"./solution.ts\");` and call the user's functions as `solution.name(...)`. This works whether the user's file uses `export function` or `module.exports`. The user's file is solution.ts, in the same folder.",
      reserved: [],
    },
    compiles: false,
    env: SCRATCH_ENV,
    hint: "A program run by Node 24 as a TypeScript file: plain JavaScript works too. Types are only erased, so leave out enums and namespaces. Print with console.log.",
    // Well above the slowest measured check, 1.3 s (a sieve to 2 million and a sort of a million numbers, start-up included; node:24-slim), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "java",
    name: "Java",
    image: "eclipse-temurin:25-jdk",
    basePattern: /^eclipse-temurin:\d+[\d._+]*-jdk$/,
    index: null,
    // Java's single-file launcher compiles the file in memory, then runs it; a compile error ends the run with an error text.
    // One garbage collector thread and the quick compiler keep the process and thread count low.
    run: file("Main.java", `exec java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 ${SCRATCH_DIR}/Main.java`),
    project: {
      userFile: "Solution.java",
      testFile: "RunTests.java",
      steps: `javac -J-XX:+UseSerialGC -J-XX:TieredStopAtLevel=1 -d ${SCRATCH_DIR}/classes ${SCRATCH_DIR}/Solution.java ${SCRATCH_DIR}/RunTests.java && exec java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -cp ${SCRATCH_DIR}/classes RunTests "$1"`,
      loads: "The user's file Solution.java holds `public class Solution` with static methods (and no main). The test program is the class `RunTests` in RunTests.java, with the `main` method, and it calls `Solution.name(...)`. Both files are compiled together.",
      reserved: ["classes"],
    },
    compiles: true,
    env: SCRATCH_ENV,
    hint: "One source file with a class that has a main method (public static void main). Print with System.out.println.",
    // Well above the slowest measured check, 2.3 s (the same heavy check, compiled in memory and run; eclipse-temurin:25-jdk), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "c",
    name: "C",
    image: "gcc:15",
    basePattern: /^gcc:\d+(?:\.\d+){0,2}$/,
    index: null,
    run: file("main.c", `gcc -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/main.c -lm && exec ${SCRATCH_DIR}/main`),
    project: {
      userFile: "solution.c",
      testFile: "run_tests.c",
      steps: `gcc -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/run_tests.c -lm && exec ${SCRATCH_DIR}/main "$1"`,
      loads: "Put `#include \"solution.c\"` at the top of the test program, which has the `main`. The user's file solution.c has the functions and no `main`.",
      reserved: ["main"],
    },
    compiles: true,
    env: SCRATCH_ENV,
    hint: "One C source file with a main function; the math library is linked. Print with printf.",
    // Well above the slowest measured check, 3.4 s (the same heavy check, compiled and run; most runs took under 1.4 s; gcc:15), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "cpp",
    name: "C++",
    image: "gcc:15",
    basePattern: /^gcc:\d+(?:\.\d+){0,2}$/,
    index: null,
    run: file("main.cpp", `g++ -std=c++23 -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/main.cpp && exec ${SCRATCH_DIR}/main`),
    project: {
      userFile: "solution.cpp",
      testFile: "run_tests.cpp",
      steps: `g++ -std=c++23 -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/run_tests.cpp && exec ${SCRATCH_DIR}/main "$1"`,
      loads: "Put `#include \"solution.cpp\"` at the top of the test program, which has the `main`. The user's file solution.cpp has the functions and no `main`.",
      reserved: ["main"],
    },
    compiles: true,
    env: SCRATCH_ENV,
    hint: "One C++23 source file with a main function. Print with std::cout.",
    // Well above the slowest measured check, 6.2 s (the first run after a fresh start, cold; later runs 1.1 to 2.2 s; gcc:15), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "go",
    name: "Go",
    image: "golang:1.26",
    basePattern: /^golang:\d+\.\d+(?:\.\d+)?$/,
    index: null,
    run: file("main.go", `exec go run ${SCRATCH_DIR}/main.go`),
    project: {
      userFile: "solution.go",
      testFile: "run_tests.go",
      steps: `exec go run ${SCRATCH_DIR}/solution.go ${SCRATCH_DIR}/run_tests.go "$1"`,
      loads: "Both files are `package main` and are built together: the user's file solution.go has the functions and no `func main`; the test program run_tests.go has the `func main` and calls them directly.",
      reserved: ["main", "go"],
    },
    compiles: true,
    env: {
      ...SCRATCH_ENV,
      // The build cache is the one filled when the container was built, read-only in a run: Go then compiles only the
      // learner's file. Without it, every run compiled the standard library again and took 15 to 51 s (golang:1.26,
      // 2026-11-30). The module folder goes in the scratch space; the image's own toolchain is used, and nothing is fetched.
      GOCACHE: GO_CACHE,
      GOPATH: `${SCRATCH_DIR}/go`,
      GOTOOLCHAIN: "local",
      GOPROXY: "off",
      CGO_ENABLED: "0",
    },
    // The same settings as a run, so a run finds every standard package already compiled. About 170 MB and 15 s more.
    prepare: `CGO_ENABLED=0 GOTOOLCHAIN=local GOCACHE=${GO_CACHE} go build std && chmod -R a+rX ${GO_CACHE}`,
    hint: "One Go file in package main with a func main. Only Go's standard library can be imported. Print with fmt.Println.",
    // Well above the slowest measured check, 3.2 s (on its checking container with the compiled standard library; golang:1.26), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "rust",
    name: "Rust",
    image: "rust:1-slim",
    basePattern: /^rust:\d+(?:\.\d+){0,2}-slim$/,
    index: null,
    // rustc directly (no cargo): the image's own CARGO_HOME and RUSTUP_HOME already hold the toolchain, and rustc needs nothing else written.
    run: file("main.rs", `rustc --edition 2024 -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/main.rs && exec ${SCRATCH_DIR}/main`),
    project: {
      userFile: "solution.rs",
      testFile: "run_tests.rs",
      steps: `rustc --edition 2024 -A warnings -o ${SCRATCH_DIR}/main ${SCRATCH_DIR}/run_tests.rs && exec ${SCRATCH_DIR}/main "$1"`,
      loads: "The test program run_tests.rs is the crate root and has the `fn main`. Put `mod solution;` at its top, which loads the user's file solution.rs, and call `solution::name(...)`. The user's functions are `pub fn`.",
      reserved: ["main"],
    },
    compiles: true,
    env: SCRATCH_ENV,
    hint: "One Rust 2024 source file with a fn main. Only Rust's standard library can be used. Print with println!.",
    // Well above the slowest measured check, 0.9 s (the same heavy check, compiled and run; rust:1-slim), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "r",
    name: "R",
    // A pinned tag, because the image's own "latest" moves. Not checked against Docker Hub when it was chosen.
    image: "r-base:4.6.2",
    basePattern: /^r-base:\d+\.\d+\.\d+$/,
    index: null,
    run: file("main.R", `exec Rscript ${SCRATCH_DIR}/main.R`),
    project: {
      userFile: "solution.R",
      testFile: "run_tests.R",
      steps: `exec Rscript ${SCRATCH_DIR}/run_tests.R "$1"`,
      loads: `Start with \`source("${SCRATCH_DIR}/solution.R")\` and call the user's functions by name. Read the scope with \`commandArgs(trailingOnly = TRUE)[1]\`.`,
      reserved: [],
    },
    compiles: false,
    env: SCRATCH_ENV,
    hint: "An R script run by Rscript. R's own packages are there; print results with print or cat.",
    // Well above the slowest measured check, 1.2 s (the same heavy check; r-base:4.6.2), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "ruby",
    name: "Ruby",
    image: "ruby:3.4-slim",
    basePattern: /^ruby:\d+\.\d+(?:\.\d+)?-slim$/,
    index: null,
    run: { how: "stdin", command: ["ruby", "-"] },
    project: {
      userFile: "solution.rb",
      testFile: "run_tests.rb",
      steps: `exec ruby ${SCRATCH_DIR}/run_tests.rb "$1"`,
      loads: "Start with `require_relative \"solution\"` and call the user's methods. The user's file is solution.rb, in the same folder.",
      reserved: [],
    },
    compiles: false,
    env: { HOME: "/tmp" },
    hint: "A Ruby script. Ruby's standard library is there. Print with puts.",
    // Well above the slowest measured check, 1.4 s (the same heavy check; ruby:3.4-slim), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
  {
    id: "bash",
    name: "Bash",
    image: "bash:5",
    basePattern: /^bash:\d+(?:\.\d+){0,2}$/,
    index: null,
    run: { how: "stdin", command: ["bash", "-s"] },
    project: {
      userFile: "solution.sh",
      testFile: "run_tests.sh",
      steps: `exec bash ${SCRATCH_DIR}/run_tests.sh "$1"`,
      loads: `Start with \`source ${SCRATCH_DIR}/solution.sh\` and call the user's functions. Sourcing runs the user's file once, so it should only define functions.`,
      reserved: [],
    },
    compiles: false,
    env: { HOME: "/tmp" },
    hint: "A Bash script. Only the small set of tools in this minimal image is there (busybox), so keep to Bash's own features.",
    // Well above the slowest measured check, 1.5 s (200,000 loop steps and a sort; bash:5), run sealed on 2026-11-30.
    timeLimitMs: 20_000,
    timeMeasured: true,
  },
];

export const PYTHON: Language = LANGUAGES[0] as Language;

/** A language by its id, or null for an id that is not in the table. */
export function languageById(id: string): Language | null {
  return LANGUAGES.find((l) => l.id === id) ?? null;
}

/** A language by its id; throws for an id not in the table (a stored record the app itself wrote always has a good one). */
export function requireLanguage(id: string): Language {
  const found = languageById(id);
  if (found === null) throw new Error(`The language "${id}" is not in the app's table.`);
  return found;
}

export const LANGUAGE_IDS = LANGUAGES.map((l) => l.id) as [LanguageId, ...LanguageId[]];

/** Whether the language runs from a file in the scratch space (and so is given the scratch space). */
export function usesScratch(language: Pick<Language, "run">): boolean {
  return language.run.how === "file";
}

/** The program and arguments that run the code that arrives on standard input. */
export function runCommand(language: Pick<Language, "run">): string[] {
  if (language.run.how === "stdin") return [...language.run.command];
  // `cat` writes the code to its file and ends at the end of the input; then the fixed steps run. sh is in every image of the table.
  return ["sh", "-c", `cat > ${SCRATCH_DIR}/${language.run.file} && ${language.run.steps}`];
}

/** The plain name of the language's library index, or null. */
export function indexName(language: Language): string | null {
  return language.index === "pypi" ? "PyPI" : language.index === "npm" ? "npm" : null;
}

/** Whether `name` is a well-formed library name for the language's index. */
export function isLibraryName(language: Language, name: string): boolean {
  return language.index === "pypi" ? isPypiName(name) : language.index === "npm" ? isNpmName(name) : false;
}

/** A library name in the form that two spellings of one library share: PyPI's normal form, or npm's lowercase. */
export function normalizeLibraryName(language: Language, name: string): string {
  return language.index === "pypi" ? normalizePypiName(name) : name.toLowerCase();
}

/** The key a library request is stored under, so one library is never asked for twice. Python's is PyPI's normal form, as it was before other languages. */
export function libraryKey(language: Language, name: string): string {
  return language.id === "python" ? normalizePypiName(name) : `${language.id}:${normalizeLibraryName(language, name)}`;
}

/** The language of a checking container recorded before languages existed: Python. */
export const DEFAULT_LANGUAGE: LanguageId = "python";
