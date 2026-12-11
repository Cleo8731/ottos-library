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
