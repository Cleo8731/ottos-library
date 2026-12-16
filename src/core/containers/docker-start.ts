// Starting Docker Desktop by itself when the app is about to use Docker and it is installed but not running (RD-59).
// The starter opens Docker Desktop, then looks at the engine every couple of seconds until it answers or a guard runs out. Its status
// is told to the window, which shows it (starting, started, failed).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { DockerStartStatus } from "../../shared/checking.ts";
import type { CommandRunner } from "./command-runner.ts";
import { findDocker, type DockerState } from "./docker.ts";

/** Where Docker Desktop's installer puts the program that opens it. */
export const DOCKER_DESKTOP_PATH = "C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe";

/**
 * How long a start may take before the app stops waiting for it. A guard against a start that never ends, not a limit on anything the
 * user gets. A full start is not measured on this computer yet (stopping Docker Desktop to time a start was not allowed, 2026-12-06);
 * waking its engine from Resource Saver took 57 s (2026-12-16). 5 minutes was the user's choice (2026-12-16), the same as the wait
 * for a waking engine (`ENGINE_WAKE_TIMEOUT_MS`, docker.ts). Each real start's time is logged (event `docker_started` with
 * `seconds`, or `docker_start_failed` with `seconds` and `reason`), so the guard can be set from real starts.
 */
export const DOCKER_START_TIMEOUT_MS = 5 * 60_000;

/** How often the engine is looked at while a start is waited for. */
export const DOCKER_START_POLL_MS = 2000;

/**
 * How long a failed start is taken as the answer for a caller that asks to reuse it (`reuseRecentFailure`). One press of Run asks
 * three times in a row, and each ask would otherwise wait out the whole guard. A guard against waiting out the guard repeatedly.
 * Not measured: a look at a stopped engine takes well under a second, and its own limit is 15 s (STATE_CHECK_TIMEOUT_MS).
 */
export const RECENT_FAILURE_MS = 15_000;

/** The reason shown when the program that opens Docker Desktop could not be run. */
export const DOCKER_LAUNCH_FAILED_REASON = "The app could not start Docker Desktop. Open it from the Start menu, then try again.";

/** The reason shown when the engine did not answer within the guard. The words always name the real guard, even in a run that fakes a short one. */
export function dockerStartTimedOutReason(): string {
  const minutes = Math.round(DOCKER_START_TIMEOUT_MS / 60_000);
  return `Docker Desktop did not finish starting within ${minutes} minutes. Open it from the Start menu and wait until it says it is running, then try again.`;
}

/** Runs a program so that it goes on running after the app closes. Resolves true once it is running, false when it could not be run. */
export type LaunchProgram = (program: string, args: readonly string[]) => Promise<boolean>;

/** Runs a real program on its own, with nothing connected to it. */
export const launchDetached: LaunchProgram = (program, args) =>
  new Promise((resolve) => {
    const child = spawn(program, [...args], { detached: true, stdio: "ignore", shell: false });
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      // Docker Desktop is the user's program now: the app does not wait for it and does not stop it when the app closes.
      child.unref();
      resolve(true);
    });
  });

export interface DockerStarterDeps {
  /** Runs the Docker program, for the looks at the engine. */
  runner: CommandRunner;
  launch: LaunchProgram;
  /** Whether a file is there; tests pass a fake. */
  fileExists?: (path: string) => boolean;
  /** Milliseconds, for the time a start takes. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  timeoutMs?: number;
  /** Told each time the status changes. */
  onChange?: (status: DockerStartStatus) => void;
  /** Writes an event to the log (`docker_started`, `docker_start_failed`). */
  log?: (kind: string, data: Record<string, unknown>) => void;
}

export interface EnsureOptions {
  /** A start that failed a moment ago is the answer, instead of waiting out another start. For the quick looks in a row that one action makes. */
  reuseRecentFailure?: boolean;
}

export class DockerStarter {
  private readonly d: Required<Pick<DockerStarterDeps, "runner" | "launch" | "fileExists" | "now" | "sleep" | "pollMs" | "timeoutMs">> & Pick<DockerStarterDeps, "onChange" | "log">;
  private current: DockerStartStatus = { state: "idle" };
  /** The look-and-start in progress; every `ensure` made meanwhile waits for it. */
  private inFlight: Promise<DockerState> | undefined;
  private lastFailure: { at: number; state: DockerState } | undefined;

  constructor(deps: DockerStarterDeps) {
    this.d = {
      runner: deps.runner,
      launch: deps.launch,
      fileExists: deps.fileExists ?? existsSync,
      now: deps.now ?? Date.now,
      sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      pollMs: deps.pollMs ?? DOCKER_START_POLL_MS,
      timeoutMs: deps.timeoutMs ?? DOCKER_START_TIMEOUT_MS,
      ...(deps.onChange === undefined ? {} : { onChange: deps.onChange }),
      ...(deps.log === undefined ? {} : { log: deps.log }),
    };
  }

  status(): DockerStartStatus {
    return this.current;
  }

  /**
   * Looks at Docker, and starts Docker Desktop when it is installed but stopped, waiting until its engine answers or the guard
   * passes. Returns what the last look found. A missing Docker is returned as it is: nothing here installs it.
   */
  ensure(options: EnsureOptions = {}): Promise<DockerState> {
    this.inFlight ??= this.run(options).finally(() => {
      this.inFlight = undefined;
    });
    return this.inFlight;
  }

  private async run(options: EnsureOptions): Promise<DockerState> {
    const found = await findDocker(this.d.runner, this.d.fileExists);
    if (found.kind === "running") {
      // A failure shown earlier is over now (the user started Docker by hand); a start that worked stays shown as it is.
      if (this.current.state === "failed") this.set({ state: "idle" });
      return found;
    }
    if (found.kind === "missing") return found;
    if (options.reuseRecentFailure === true && this.lastFailure !== undefined && this.d.now() - this.lastFailure.at < RECENT_FAILURE_MS) return this.lastFailure.state;

    const began = this.d.now();
    this.set({ state: "starting", since: new Date(began).toISOString() });
    const launched = this.d.fileExists(DOCKER_DESKTOP_PATH) ? await this.d.launch(DOCKER_DESKTOP_PATH, []) : await this.d.launch(found.program, ["desktop", "start", "--detach"]);
    if (!launched) return this.fail(began, found, "could_not_launch", DOCKER_LAUNCH_FAILED_REASON);

    for (;;) {
      const look = await findDocker(this.d.runner, this.d.fileExists);
      if (look.kind === "running") {
        this.lastFailure = undefined;
        this.d.log?.("docker_started", { seconds: this.secondsSince(began) });
        this.set({ state: "started" });
        return look;
      }
      if (this.d.now() - began >= this.d.timeoutMs) return this.fail(began, look, "timed_out", dockerStartTimedOutReason());
      await this.d.sleep(this.d.pollMs);
    }
  }

  private fail(began: number, state: DockerState, reason: string, words: string): DockerState {
    this.lastFailure = { at: this.d.now(), state };
    this.d.log?.("docker_start_failed", { seconds: this.secondsSince(began), reason });
    this.set({ state: "failed", reason: words });
    return state;
  }

  private secondsSince(began: number): number {
    return Math.round((this.d.now() - began) / 100) / 10;
  }

  private set(status: DockerStartStatus): void {
    this.current = status;
    this.d.onChange?.(status);
  }
}
