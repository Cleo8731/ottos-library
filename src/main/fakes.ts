// Fakes for the screenshot tours (scripts/design-tour/setup.json) and for trying the two setup screens on a computer that has git and
// a Claude sign-in: environment switches that make git look missing and Claude look signed out, and stand-ins for Windows' installer and
// Claude Code's sign-in that wait a moment and then fail (the first time or two) or succeed (after that).
//
// The switches are honoured only when the app is not packaged (run from the project) or OTTO_SHOTS=1 (a screenshot run), so an installed
// app cannot be told it has no git by a stray variable. They change what the screens show; nothing is installed or signed in.
import type { CommandRunner, RunResult } from "../core/containers/command-runner.ts";
import type { LaunchProgram } from "../core/containers/docker-start.ts";
import type { ProcessExit, ProcessHandle, ProcessStarter } from "../core/process.ts";
import type { SignInStatus } from "../core/calls/sign-in.ts";
import type { FindGitResult } from "../core/git-program.ts";
import type { UsageReader } from "../core/calls/usage-reader.ts";
import { CODEX_MODELS_KNOWN, GEMINI_MODELS_KNOWN, parseClaudeModels, type ModelChoice } from "../core/calls/models.ts";
import type { ToolStatus } from "../core/calls/tool-process.ts";
import type { ToolProvider } from "../shared/settings.ts";
import { shotsMode } from "./shots-mode.ts";

type Env = Readonly<Record<string, string | undefined>>;

export const FAKE_NO_GIT_ENV = "OTTO_FAKE_NO_GIT";
export const FAKE_SIGNED_OUT_ENV = "OTTO_FAKE_SIGNED_OUT";
export const FAKE_NO_DOCKER_ENV = "OTTO_FAKE_NO_DOCKER";
export const FAKE_DOCKER_STOPPED_ENV = "OTTO_FAKE_DOCKER_STOPPED";
/** Practice schedules planned by code instead of the practice scheduler's call (tours run with model calls off). */
export const FAKE_SCHEDULER_ENV = "OTTO_FAKE_SCHEDULER";
/** Claude's usage read as this percent of the 5-hour window instead of asking Claude: the usage stop's notices and Resume now, in a tour. */
export const FAKE_USAGE_ENV = "OTTO_FAKE_USAGE";
/**
 * What the two command-line tools say about themselves, instead of starting them: a list such as "codex=signed_out,gemini=hydrogen".
 * A tool's word is "ready", "signed_out", "not_installed", or "hydrogen" (Gemini only: ready, on a plan that offers Hydrogen alone).
 * A tool the list leaves out is asked for real.
 */
export const FAKE_TOOLS_ENV = "OTTO_FAKE_TOOLS";
/** "1": Claude's models are the list the Agent SDK gave on 2026-12-11 (FAKE_CLAUDE_ROWS), instead of asking Claude Code. */
export const FAKE_CLAUDE_MODELS_ENV = "OTTO_FAKE_CLAUDE_MODELS";
/** "missing" or "present": the drawing tools of figures read as that, with no question to Docker; a download of them only waits. */
export const FAKE_FIGURE_TOOLS_ENV = "OTTO_FAKE_FIGURE_TOOLS";
/** How long a fake installer or sign-in waits before it ends, in milliseconds. */
export const FAKE_WAIT_ENV = "OTTO_FAKE_WAIT_MS";
/** A wait long enough to photograph the working state (a shot takes about a second), short enough for a tour. */
const DEFAULT_FAKE_WAIT_MS = 4000;

export interface Fakes {
  noGit: boolean;
  signedOut: boolean;
  noDocker: boolean;
  dockerStopped: boolean;
  scheduler: boolean;
  /** The 5-hour window's percent the fake usage reading gives; null reads Claude's real usage. */
  usage: number | null;
  /** What each tool says about itself; a tool not named is asked for real. */
  tools: Partial<Record<ToolProvider, FakeTool>>;
  /** Claude's models as a fixed list; null asks Claude Code. */
  claudeModels: (() => Promise<ModelChoice[]>) | null;
  /** The drawing tools of figures as a fixed answer; null asks Docker. */
  figureTools: "missing" | "present" | null;
  waitMs: number;
}

const EFFORTS_5 = ["low", "medium", "high", "xhigh", "max"];
/** The rows the Agent SDK's `supportedModels()` gave on 2026-12-11, cut to the fields the app reads. */
const FAKE_CLAUDE_ROWS = [
  { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default (recommended)", supportedEffortLevels: EFFORTS_5 },
  { value: "opus", resolvedModel: "claude-opus-5-5", displayName: "Opus 5.5", supportedEffortLevels: EFFORTS_5 },
  { value: "fable", resolvedModel: "claude-fable-5-2", displayName: "Fable 5.2", supportedEffortLevels: EFFORTS_5 },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5", supportedEffortLevels: EFFORTS_5 },
  { value: "haiku", resolvedModel: "claude-haiku-5-5", displayName: "Haiku 5.5", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-fable-5-1", resolvedModel: "claude-fable-5-1", displayName: "Fable 5.1", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-haiku-4-5-20251001", resolvedModel: "claude-haiku-4-5-20251001", displayName: "Haiku 4.5" },
  { value: "claude-sonnet-5", resolvedModel: "claude-sonnet-5", displayName: "Sonnet 5", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-opus-5", resolvedModel: "claude-opus-5", displayName: "Opus 5", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-fable-5", resolvedModel: "claude-fable-5", displayName: "Fable 5", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-opus-4-8", resolvedModel: "claude-opus-4-8", displayName: "Opus 4.8", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-opus-4-7", resolvedModel: "claude-opus-4-7", displayName: "Opus 4.7", supportedEffortLevels: EFFORTS_5 },
  { value: "claude-opus-4-6", resolvedModel: "claude-opus-4-6", displayName: "Opus 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
  { value: "claude-sonnet-4-6", resolvedModel: "claude-sonnet-4-6", displayName: "Sonnet 4.6", supportedEffortLevels: ["low", "medium", "high", "max"] },
];

/** A tool's stand-in for Settings and the welcome page: whether it can run, and the models it offers. */
export interface FakeTool {
  status(): Promise<ToolStatus>;
  models(): Promise<ModelChoice[]>;
}

function fakeTools(spec: string | undefined): Partial<Record<ToolProvider, FakeTool>> {
  const out: Partial<Record<ToolProvider, FakeTool>> = {};
  for (const part of (spec ?? "").split(",")) {
    const [name, word] = part.split("=").map((s) => s.trim());
    if (name !== "codex" && name !== "gemini") continue;
    const status: ToolStatus = word === "signed_out" ? { ok: false, notInstalled: false, detail: "not signed in" } : word === "not_installed" ? { ok: false, notInstalled: true, detail: "not installed" } : { ok: true };
    const all = name === "codex" ? CODEX_MODELS_KNOWN : GEMINI_MODELS_KNOWN;
    const models = !status.ok ? [] : word === "hydrogen" ? all.filter((m) => m.id.endsWith("-hydrogen")) : [...all];
    out[name] = { status: () => Promise.resolve(status), models: () => Promise.resolve(models) };
  }
  return out;
}

/** The fakes the environment asks for; none for a packaged app that is not a screenshot run. */
export function fakeSwitches(env: Env, packaged: boolean): Fakes {
  const allowed = !packaged || shotsMode(env);
  const waited = Number(env[FAKE_WAIT_ENV]);
  const used = Number(env[FAKE_USAGE_ENV]);
  return {
    noGit: allowed && env[FAKE_NO_GIT_ENV] === "1",
    signedOut: allowed && env[FAKE_SIGNED_OUT_ENV] === "1",
    noDocker: allowed && env[FAKE_NO_DOCKER_ENV] === "1",
    dockerStopped: allowed && env[FAKE_DOCKER_STOPPED_ENV] === "1",
    scheduler: allowed && env[FAKE_SCHEDULER_ENV] === "1",
    usage: allowed && env[FAKE_USAGE_ENV] !== undefined && env[FAKE_USAGE_ENV] !== "" && Number.isFinite(used) ? used : null,
    tools: allowed ? fakeTools(env[FAKE_TOOLS_ENV]) : {},
    claudeModels: allowed && env[FAKE_CLAUDE_MODELS_ENV] === "1" ? () => Promise.resolve(parseClaudeModels(FAKE_CLAUDE_ROWS)) : null,
    figureTools: allowed && (env[FAKE_FIGURE_TOOLS_ENV] === "missing" || env[FAKE_FIGURE_TOOLS_ENV] === "present") ? env[FAKE_FIGURE_TOOLS_ENV] : null,
    waitMs: Number.isFinite(waited) && waited >= 0 && env[FAKE_WAIT_ENV] !== undefined && env[FAKE_WAIT_ENV] !== "" ? waited : DEFAULT_FAKE_WAIT_MS,
  };
}

/** A program that prints its lines at once, waits, and ends with the code. Stopping it ends it with no code. */
function fakeProgram(lines: readonly string[], waitMs: number, code: number, onSuccess?: () => void): ProcessHandle {
  const listeners: ((text: string) => void)[] = [];
  let finish: (exit: ProcessExit) => void = () => undefined;
  const exited = new Promise<ProcessExit>((resolve) => {
    finish = resolve;
  });
  let ended = false;
  let said = false;
  const say = (): void => {
    if (said) return;
    said = true;
    for (const line of lines) for (const listener of listeners) listener(`${line}\n`);
  };
  const end = (exit: ProcessExit): void => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    // A program that ends before its lines were printed (a short fake wait) prints them first.
    say();
    if (exit.code === 0) onSuccess?.();
    finish(exit);
  };
  const timer = setTimeout(() => end({ code }), waitMs);
  // The caller adds its listener right after the start, so the lines come a moment later.
  setTimeout(say, 50);
  return { onOutput: (l) => void listeners.push(l), write: () => undefined, kill: () => end({ code: null }), exited };
}

export interface FakeGit {
  /** For `resolveGit`'s place: git looks missing until the fake installer has succeeded. */
  find: (real: () => Promise<FindGitResult>) => Promise<FindGitResult>;
  /** Stands in for winget: the first run fails, the second succeeds. */
  start: ProcessStarter;
}

export function fakeGit(waitMs: number): FakeGit {
  let installed = false;
  let runs = 0;
  return {
    find: (real) => (installed ? real() : Promise.resolve({ found: false })),
    start: () => {
      runs++;
      if (runs % 2 === 1) return fakeProgram(["Found Git [Git.Git] Version 2.56.1", "Downloading https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.1/Git-2.56.1-64-bit.exe", "Installer failed with exit code: 1603"], waitMs, 1);
      return fakeProgram(["Found Git [Git.Git] Version 2.56.1", "Successfully installed"], waitMs, 0, () => {
        installed = true;
      });
    },
  };
}

export interface FakeSignIn {
  check: () => Promise<SignInStatus>;
  /** Stands in for `claude auth login`: the first two runs fail (a tour stops one with Cancel), the third succeeds. */
  start: ProcessStarter;
}

const FAKE_SIGN_IN_LINES = ["Opening browser to sign in…", "If the browser didn't open, visit:", "https://claude.ai/oauth/authorize?code=true&client_id=00000000-fake&response_type=code", "Paste code here if prompted > "];

export function fakeSignIn(waitMs: number): FakeSignIn {
  let signedIn = false;
  let runs = 0;
  return {
    check: () => Promise.resolve(signedIn ? { signedIn: true } : { signedIn: false, reason: "Claude isn't signed in." }),
    start: () => {
      runs++;
      if (runs < 3) return fakeProgram([...FAKE_SIGN_IN_LINES, "Couldn't log in: the sign-in page was closed before it finished."], waitMs, 1);
      return fakeProgram([...FAKE_SIGN_IN_LINES, "Login successful."], waitMs, 0, () => {
        signedIn = true;
      });
    },
  };
}

const NO_RUN: Omit<RunResult, "exitCode" | "startError" | "stderr"> = { stdout: "", timedOut: false, outputCut: false, durationMs: 5 };

export interface FakeNoDocker {
  /** Every Docker look goes through it: Docker's program is missing until the fake installer has succeeded, then the real one answers. */
  runner: CommandRunner;
  /** Stands in for winget: the first run fails, the second succeeds and says a restart is needed. */
  start: ProcessStarter;
}

export function fakeNoDocker(real: CommandRunner, waitMs: number): FakeNoDocker {
  let installed = false;
  let runs = 0;
  return {
    runner: { run: (program, args, options) => (installed ? real.run(program, args, options) : Promise.resolve({ ...NO_RUN, exitCode: null, startError: "ENOENT", stderr: "" })) },
    start: () => {
      runs++;
      if (runs % 2 === 1) {
        return fakeProgram(["Found Docker Desktop [Docker.DockerDesktop] Version 4.101.0", "Downloading https://desktop.docker.com/win/main/amd64/247714/Docker%20Desktop%20Installer.exe", "Installer failed with exit code: 1603"], waitMs, 1);
      }
      return fakeProgram(["Found Docker Desktop [Docker.DockerDesktop] Version 4.101.0", "Successfully installed", "Restart your PC to finish installation."], waitMs, 0, () => {
        installed = true;
      });
    },
  };
}

export interface FakeStoppedDocker {
  /** Every Docker look goes through it: Docker's engine does not answer until the fake wait after a launch is over, then the real one answers. */
  runner: CommandRunner;
  /** Stands in for opening Docker Desktop: it opens nothing and starts the fake wait. */
  launch: LaunchProgram;
  /** The starter's guard in this run: well past the fake wait, so a tour sees the start end as it does on a working computer. */
  timeoutMs: number;
}

export function fakeStoppedDocker(real: CommandRunner, waitMs: number): FakeStoppedDocker {
  let launchedAt: number | undefined;
  const up = (): boolean => launchedAt !== undefined && Date.now() - launchedAt >= waitMs;
  return {
    runner: {
      run: (program, args, options) =>
        up() ? real.run(program, args, options) : Promise.resolve({ ...NO_RUN, exitCode: 1, startError: null, stderr: "failed to connect to the docker API" }),
    },
    launch: () => {
      launchedAt ??= Date.now();
      return Promise.resolve(true);
    },
    timeoutMs: waitMs + 20_000,
  };
}

/** A starter that starts nothing: a copy of the app with every model call switched off (OTTO_NO_CALLS) must never run an installer or sign in on this computer. */
export const refusingStarter: ProcessStarter = () => {
  const listeners: ((text: string) => void)[] = [];
  const exited = new Promise<ProcessExit>((resolve) => {
    setTimeout(() => {
      for (const listener of listeners) listener("Model calls are switched off in this copy of the app, so nothing was run.\n");
      resolve({ code: 1 });
    }, 20);
  });
  return { onOutput: (listener) => void listeners.push(listener), write: () => undefined, kill: () => undefined, exited };
};

/** A launcher that opens nothing: a copy of the app with every model call switched off must never open Docker Desktop on this computer. It says the program could not be opened. */
export const refusingLaunch: LaunchProgram = () => Promise.resolve(false);

/** A usage reading of `percent` in the 5-hour window, which resets two hours after the app started; the weekly window is at 10%. */
export function fakeUsageReader(percent: number, startedAt: number = Date.now()): UsageReader {
  const fiveReset = new Date(startedAt + 2 * 3_600_000).toISOString();
  const weekReset = new Date(startedAt + 5 * 86_400_000).toISOString();
  return async () => ({ rate_limits_available: true, rate_limits: { five_hour: { utilization: percent, resets_at: fiveReset }, seven_day: { utilization: 10, resets_at: weekReset } } });
}
