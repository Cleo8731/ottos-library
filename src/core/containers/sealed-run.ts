// The sealed run (RD-60's base): runs a short piece of code in a container that can reach nothing.
// The code goes in on standard input. The container has no network, no folder of the user's, a
// read-only root with a small scratch space, no extra powers, a user with no rights, and limits on
// memory, processor, processes and time. Whatever the code does, it ends when the run ends: the
// container is removed even when the run fails or is killed.
// A language that must write its code to a file, compile it or run it from a file (RD-64) gets one more
// scratch space, /work, where programs may run; every other seal is the same for every language.
import { randomBytes } from "node:crypto";
import { ENGINE_WAKE_TIMEOUT_MS, desktopEngineStatus, type DockerCli } from "./docker.ts";
import { PYTHON, SCRATCH_DIR, runCommand, usesScratch, type RunKind } from "./languages.ts";
import { isImageReference } from "./names.ts";

// The limits below are guards against a broken run (an endless loop, a memory hog, a runaway print),
// not limits on what the user gets. Each sits well above the largest real case measured on 2026-11-30,
// with python:3.13-slim (standard library only) through this file's own runSealed, three runs of each:
//   a one-line print: 0.4-0.8 s, 6 MB;
//   a typical check (a set, 40,320 permutations, a sum of 199 fractions): 0.4-0.6 s, 11 MB;
//   a heavy check (a prime sieve to 2,000,000, sorting 1,000,000 numbers, a 500,000-key dict): 0.8-1.3 s, 108 MB;
//   a 100 x 100 multiplication table printed: 46,309 bytes of output.
// Memory is the container's own peak (/sys/fs/cgroup/memory.peak). Libraries such as numpy and sympy
// were not measured (that needs a second download); measure them when the first checking container is built.
// The other nine languages were run the same way on 2026-11-30 (the same three checks, three runs each, inside these
// same limits): every run finished, with the slowest at 6.2 s (a cold C++ compile) and the largest steady peak 170 MB
// (C++ compiling). A language's first run after a fresh start can show a higher peak (Rust's was 478 MB), because the
// toolchain's files read from disk are counted too; that memory is a cache the system takes back, and no run was stopped.

/** Memory the code may use, swap included: about 3 times the largest steady peak (170 MB, a C++ compile), leaving room for numpy and sympy. */
export const RUN_MEMORY = "512m";
/** Processors the code may use. Every measured check ran on one processor in under 1.3 s. */
export const RUN_CPUS = "1";
/**
 * Processes and threads the code may start. Every measured check fit: a Python check is one process with one thread (the
 * number libraries' own thread pools are kept to one thread below), and a Java start, a `go run` and a gcc compile all ran.
 */
export const RUN_PIDS = 64;
/** Size of the writable scratch space at /tmp. No measured check wrote to it; it is there for a library's cache files. */
export const RUN_TMP_SIZE = "64m";
/**
 * Size of /work, the extra scratch space that only the languages which write their code to a file get (RD-64): the source file,
 * the compiled program, and the small caches a toolchain writes (Go's large standard-library cache is built into its checking
 * container instead). Every measured run of the seven such languages fit in it (2026-11-30); a compiled check is a few MB. It is a
 * guard against a runaway write, and it counts against the run's memory (tmpfs is memory), so it is kept well under it.
 */
export const RUN_SCRATCH_SIZE = "128m";
// How long a run may take is each language's own guard (`timeLimitMs` in languages.ts, with its basis).
/** The most bytes kept of each of standard output and standard error; the rest is dropped and the result says so. About 5.6 times the largest measured output (a 100 x 100 table, 46,309 bytes); a checked answer is usually a few lines. */
export const RUN_OUTPUT_LIMIT_BYTES = 256 * 1024;
/** How long cleaning up after a run (killing and removing the container) may take. A guard; Docker removes a stopped container in well under a second. */
const CLEANUP_TIMEOUT_MS = 20_000;

/** The user the code runs as: "nobody" and its group, by number so the image needs no such account. */
const RUN_USER = "65534:65534";
/** The scratch space's mount options that make it the run user's own (see RUN_USER). */
const SCRATCH_OWNER = "uid=65534,gid=65534,mode=0700";

/** The label every sealed container carries, so a stray one can be found by it. */
export const SEALED_RUN_LABEL = "otto-sealed-run";

export interface SealedRunRequest {
  /** The checking container, as named in Docker's store. */
  image: string;
  /** The code; it is sent on standard input. */
  code: string;
  /** The language the code is in, which decides how it is run, its scratch space and its time limit; Python by default. */
  language?: RunKind;
  /** Overrides the language's time limit. */
  timeoutMs?: number;
  /**
   * A code box run (PD-26): `code` is then the shell script that writes the user's file, the test program and the data files into /work and runs
   * the language's fixed steps (`projectScript`), and `scope` is the one argument the test program gets. It always gets the scratch space.
   */
  project?: { scope: string };
}

export interface SealedRunResult {
  stdout: string;
  stderr: string;
  /** The code's exit code; null when the run was killed or Docker could not start it. */
  exitCode: number | null;
  /** True when the time limit ended the run: the container was killed, and stdout and stderr hold what it had printed. */
  timedOut: boolean;
  /** True when output past RUN_OUTPUT_LIMIT_BYTES was dropped. */
  outputCut: boolean;
  /** Set when Docker could not start the run (for example, the image is missing); null otherwise. */
  startError: string | null;
  durationMs: number;
  /** True when the container could not be confirmed gone afterwards. Should never be true. */
  containerLeftBehind: boolean;
}

/** The arguments of `docker run` for one sealed run. Nothing here mounts anything, and nothing gives the container a network. */
export function sealedRunArgs(name: string, image: string, language: RunKind = PYTHON, project?: { scope: string }): string[] {
  const scratch = project !== undefined || usesScratch(language);
  return [
    "run",
    "--rm", // Docker removes the container when it stops.
    "--interactive", // keeps standard input open for the code
    "--pull", "never", // never download an image the user has not said yes to
    "--name", name,
    "--label", `${SEALED_RUN_LABEL}=1`,
    "--network", "none",
    "--read-only",
    "--tmpfs", `/tmp:rw,noexec,nosuid,size=${RUN_TMP_SIZE}`,
    // The only place a program may be run from: the compiled program, or a runtime that writes a program into it. It
    // belongs to the run's user and no one else, because a fresh tmpfs belongs to root and the run user could not write to it.
    ...(scratch ? ["--tmpfs", `${SCRATCH_DIR}:rw,exec,nosuid,nodev,size=${RUN_SCRATCH_SIZE},${SCRATCH_OWNER}`] : []),
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--user", RUN_USER,
    "--memory", RUN_MEMORY,
    "--memory-swap", RUN_MEMORY, // the same number: no swap
    "--cpus", RUN_CPUS,
    "--pids-limit", String(RUN_PIDS),
    "--workdir", scratch ? SCRATCH_DIR : "/tmp",
    ...Object.entries(language.env).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
    image,
    // A code box run reads its script (the files, then the steps) from standard input; `sh` is in every image of the table.
    ...(project === undefined ? runCommand(language) : ["sh", "-s", project.scope]),
  ];
}

const newName = (): string => `otto-run-${randomBytes(6).toString("hex")}`;

/**
 * Wakes Docker's engine when Docker Desktop's Resource Saver has put it to sleep, so that the runs that follow are timed on their
 * code and never on the wake (57 s measured 2026-12-16, against a Python run's 20 s). Called where the app decides to run: before
 * a call that gets the code tool, before Practice's code box runs, before a figure is drawn. Docker Desktop says whether the engine
 * is asleep without waking it; when it is, an empty container is made from `image` (nothing runs in it) and removed, and Docker
 * answers the making once the engine is up, within `ENGINE_WAKE_TIMEOUT_MS`. Never throws: a wake that fails leaves the runs to go
 * as they would have.
 */
export async function wakeEngine(docker: DockerCli, image: string, containerName: () => string = newName): Promise<void> {
  try {
    const status = await desktopEngineStatus(docker);
    if (status === null || status === "running" || !isImageReference(image)) return;
    const name = containerName();
    await docker.run(["create", "--name", name, "--label", `${SEALED_RUN_LABEL}=1`, "--network", "none", "--pull", "never", image, "sh"], { timeoutMs: ENGINE_WAKE_TIMEOUT_MS });
    await docker.run(["rm", "--force", name], { timeoutMs: CLEANUP_TIMEOUT_MS });
  } catch {
    // The wake is a help: without it the first run may run out of time while the engine wakes, as before.
  }
}

/** Runs code in a sealed container and reports what came out. Does not ask Docker for anything but this run and its cleanup. */
export async function runSealed(docker: DockerCli, request: SealedRunRequest, containerName: () => string = newName): Promise<SealedRunResult> {
  if (!isImageReference(request.image)) {
    return { stdout: "", stderr: "", exitCode: null, timedOut: false, outputCut: false, startError: `"${request.image}" is not an image name.`, durationMs: 0, containerLeftBehind: false };
  }
  const name = containerName();
  const language = request.language ?? PYTHON;
  const run = await docker.run(sealedRunArgs(name, request.image, language, request.project), {
    input: request.code,
    timeoutMs: request.timeoutMs ?? language.timeLimitMs,
    maxOutputBytes: RUN_OUTPUT_LIMIT_BYTES,
  });
  const clean = run.exitCode === 0 && !run.timedOut && run.startError === null;
  let containerLeftBehind = false;
  if (!clean) {
    // Stopping the docker program does not stop the container, so the container is killed by its name,
    // then removed, whatever way the run went wrong.
    if (run.timedOut) await docker.run(["kill", name], { timeoutMs: CLEANUP_TIMEOUT_MS });
    const removed = await docker.run(["rm", "--force", name], { timeoutMs: CLEANUP_TIMEOUT_MS });
    containerLeftBehind = !(removed.exitCode === 0 || /no such container/i.test(removed.stderr));
  }
  return {
    stdout: run.stdout,
    stderr: run.stderr,
    exitCode: run.exitCode,
    timedOut: run.timedOut,
    outputCut: run.outputCut,
    startError: run.startError,
    durationMs: run.durationMs,
    containerLeftBehind,
  };
}
