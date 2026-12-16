// Finding the Docker command-line program and asking whether its engine is running (RD-59). This file
// only looks. Starting Docker Desktop is docker-start.ts, and installing it is src/core/docker-install.ts.
import { existsSync } from "node:fs";
import { DOCKER_DOWNLOAD_URL, type CheckingState } from "../../shared/checking.ts";
import type { CommandRunner, RunOptions, RunResult } from "./command-runner.ts";

/** Where Docker Desktop puts its command-line program on Windows, for when it is not on the PATH. */
export const DOCKER_FALLBACK_PATH = "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";

/**
 * How long "is the engine running?" may take before it counts as not running. A guard against a hung
 * program. Measured 2026-11-30: `docker version` answered in 0.22 s on this computer with the engine
 * running; 15 s is about 70 times that.
 */
export const STATE_CHECK_TIMEOUT_MS = 15_000;

/** The most output kept from a quick question to Docker. A guard; the answers are a line or two. */
export const SMALL_OUTPUT_BYTES = 64 * 1024;

/**
 * How long a look at an image waits for an engine that is asleep. Docker Desktop's Resource Saver stops its engine after
 * about five idle minutes, while Docker Desktop itself still answers `docker version`; a question that needs the engine
 * wakes it and is answered once it is up. Measured 2026-12-16: a wake after 1 h 23 min asleep took 57 s. 5 minutes was the
 * user's choice (2026-12-16), the same as Docker Desktop's start guard (`DOCKER_START_TIMEOUT_MS`).
 */
export const ENGINE_WAKE_TIMEOUT_MS = 5 * 60_000;

/** How often a look that could not reach a waking engine is made again. */
export const ENGINE_WAKE_POLL_MS = 2000;

/**
 * Docker Desktop's own word for its engine, which it gives without waking it: "running", or "stopped" while Resource Saver has it
 * asleep (`docker version` is still answered then). Null when Docker Desktop does not say: another Docker, or one without the
 * `docker desktop` command. Measured 2026-12-16: about 0.26 s, engine asleep.
 */
export async function desktopEngineStatus(docker: DockerCli): Promise<string | null> {
  const result = await docker.run(["desktop", "status", "--format", "json"], { timeoutMs: STATE_CHECK_TIMEOUT_MS });
  if (result.exitCode !== 0 || result.timedOut) return null;
  try {
    const status: unknown = (JSON.parse(result.stdout) as { Status?: unknown }).Status;
    return typeof status === "string" ? status.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Docker's words when its engine cannot be reached yet, as opposed to an answer from the engine. */
const ENGINE_UNREACHABLE = /cannot connect to the docker|error during connect|docker daemon is not running|is starting|internal server error|pipe[\\/]docker/i;

/** Docker's words for an image that is not in its store. */
const NO_SUCH_IMAGE = /no such (?:image|object)/i;

/** What a look at one image in Docker's store found. */
export type ImageLook =
  | { kind: "present"; /** The size Docker reports on disk, or null when its answer was not a number. */ sizeBytes: number | null }
  | { kind: "absent" }
  /** Docker did not say: the engine did not answer within the wait, or the look failed another way (`said` is Docker's last line). */
  | { kind: "unknown"; said: string };

/** How long a look waits for a waking engine; the clock and the pause are for tests. */
export interface EngineWait {
  timeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const lastLineOf = (text: string): string => text.trim().split(/\r?\n/).filter((l) => l.trim() !== "").at(-1) ?? "";

/**
 * Looks whether an image is in Docker's store, waiting for an engine that is still waking (`ENGINE_WAKE_TIMEOUT_MS`). The look
 * itself wakes a sleeping engine and is answered once it is up; a look that cannot reach the engine yet is made again every
 * `ENGINE_WAKE_POLL_MS`. `reference` must already be a checked image reference (`isImageReference`).
 */
export async function lookAtImage(docker: DockerCli, reference: string, wait: EngineWait = {}): Promise<ImageLook> {
  const now = wait.now ?? Date.now;
  const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = wait.timeoutMs ?? ENGINE_WAKE_TIMEOUT_MS;
  const until = now() + timeoutMs;
  const waited = `Docker's engine did not answer within ${Math.round(timeoutMs / 1000)} s`;
  for (;;) {
    const left = until - now();
    if (left <= 0) return { kind: "unknown", said: waited };
    const result = await docker.run(["image", "inspect", "--format", "{{.Size}}", reference], { timeoutMs: left });
    if (result.startError !== null) return { kind: "unknown", said: `Docker could not be started: ${result.startError}` };
    if (result.timedOut) return { kind: "unknown", said: waited };
    if (result.exitCode === 0) {
      const size = Number.parseInt(result.stdout.trim(), 10);
      return { kind: "present", sizeBytes: Number.isSafeInteger(size) && size >= 0 ? size : null };
    }
    if (NO_SUCH_IMAGE.test(result.stderr)) return { kind: "absent" };
    if (!ENGINE_UNREACHABLE.test(result.stderr)) return { kind: "unknown", said: lastLineOf(result.stderr) || `docker image inspect ended with code ${result.exitCode}` };
    await sleep(Math.min(wait.pollMs ?? ENGINE_WAKE_POLL_MS, Math.max(0, until - now())));
  }
}

export type DockerState =
  /** No Docker program was found, on the PATH or at the usual place. */
  | { kind: "missing" }
  /** The program is there but its engine does not answer: Docker Desktop is not running. */
  | { kind: "stopped"; program: string }
  | { kind: "running"; program: string; serverVersion: string };

/** The Docker program, found once, that the other container code runs commands through. */
export class DockerCli {
  readonly runner: CommandRunner;
  /** "docker" (on the PATH) or the full path of docker.exe. */
  readonly program: string;

  constructor(runner: CommandRunner, program: string) {
    this.runner = runner;
    this.program = program;
  }

  /** Runs one docker command with its arguments given as a list (never as one text for a shell). */
  run(args: readonly string[], options: Partial<RunOptions> = {}): Promise<RunResult> {
    return this.runner.run(this.program, args, { maxOutputBytes: SMALL_OUTPUT_BYTES, ...options });
  }
}

/** Looks for the Docker program (the PATH first, then the usual place) and asks it whether the engine is running. */
export async function findDocker(runner: CommandRunner, fileExists: (path: string) => boolean = existsSync): Promise<DockerState> {
  const candidates = ["docker", ...(fileExists(DOCKER_FALLBACK_PATH) ? [DOCKER_FALLBACK_PATH] : [])];
  for (const program of candidates) {
    const result = await runner.run(program, ["version", "--format", "{{.Server.Version}}"], { timeoutMs: STATE_CHECK_TIMEOUT_MS, maxOutputBytes: SMALL_OUTPUT_BYTES });
    // The program could not be started: it is not at this place.
    if (result.startError !== null) continue;
    const version = result.stdout.trim();
    if (result.exitCode === 0 && !result.timedOut && version !== "") return { kind: "running", program, serverVersion: version };
    return { kind: "stopped", program };
  }
  return { kind: "missing" };
}

/** The program of a running engine, as a DockerCli; null when Docker is missing or stopped. */
export function dockerCliOf(runner: CommandRunner, state: DockerState): DockerCli | null {
  return state.kind === "running" ? new DockerCli(runner, state.program) : null;
}

/** What the window is told about a Docker state (Settings > Checking code). */
export function checkingStateOf(state: DockerState): CheckingState {
  return { docker: state.kind, engineVersion: state.kind === "running" ? state.serverVersion : null, downloadUrl: DOCKER_DOWNLOAD_URL };
}
