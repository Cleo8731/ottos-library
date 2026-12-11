// Starting a provider's command-line tool: Codex (codex-backend.ts) and Antigravity (gemini-backend.ts) are both programs the
// user installed, which print their events as lines of JSON. This file holds what the two share: a short command that prints
// and ends, a long one whose lines are read as they arrive, and the way to end a tool with the helpers it started.
import { execFile, spawn } from "node:child_process";
import { callsSwitchedOff, NO_CALLS_MESSAGE } from "./no-calls.ts";

/** The tool's program is not on this computer. */
export class ToolMissing extends Error {}

/** Whether a tool is installed and signed in. */
export type ToolStatus = { ok: true } | { ok: false; notInstalled: boolean; detail: string };

/** Ends a process and the ones it started (a tool starts helpers); on Windows `kill` alone leaves them. */
export function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === "win32") {
    execFile("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true }, () => undefined);
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It has ended already.
    }
  }
}

/** Runs a short command of a tool and gives what it printed; rejects with ToolMissing when the program is not there. `name` is the tool's, for that error. */
export function quick(name: string, program: string, args: readonly string[], env: Record<string, string>, timeoutMs: number): Promise<{ code: number; text: string; out: string }> {
  return new Promise((resolve, reject) => {
    execFile(program, [...args], { env, encoding: "utf8", windowsHide: true, timeout: timeoutMs, maxBuffer: 16_000_000 }, (err, stdout, stderr) => {
      if (err !== null && (err as NodeJS.ErrnoException).code === "ENOENT") reject(new ToolMissing(`${name} is not installed`));
      else resolve({ code: err === null ? 0 : typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1, text: `${stdout}${stderr}`, out: stdout });
    });
  });
}

export interface LineRun {
  /** The tool's name, for error text. */
  name: string;
  program: string;
  args: readonly string[];
  env: Record<string, string>;
  cwd: string;
  /** What the tool reads on its standard input; the input is closed after it. */
  stdin: string;
  /** Stops the run. */
  signal: AbortSignal;
}

/**
 * Runs a tool and gives each line of JSON it prints, as it arrives. Throws ToolMissing when the program is not there, and Error
 * with the last lines of the tool's error stream when it ends badly without having been stopped.
 */
export async function* runLines(run: LineRun): AsyncGenerator<Record<string, unknown>> {
  // A second line of defence behind the call layer's own check: with OTTO_NO_CALLS=1 no tool is started.
  if (callsSwitchedOff()) throw new Error(NO_CALLS_MESSAGE);
  const child = spawn(run.program, [...run.args], { cwd: run.cwd, env: run.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const lines: Record<string, unknown>[] = [];
  let wake: (() => void) | undefined;
  let ended: { code: number | null } | undefined;
  let failure: Error | undefined;
  const poke = (): void => {
    wake?.();
    wake = undefined;
  };

  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    for (let at = buffer.indexOf("\n"); at >= 0; at = buffer.indexOf("\n")) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line.startsWith("{")) continue;
      try {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      } catch {
        // A line that is not an event is a log line.
      }
    }
    poke();
  });
  // The tool's own log lines go to the error stream; the last few say why a run that printed no error event failed.
  let stderrTail = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-4000);
  });
  child.on("error", (e) => {
    failure = (e as NodeJS.ErrnoException).code === "ENOENT" ? new ToolMissing(`${run.name} is not installed`) : e;
    poke();
  });
  child.on("close", (code) => {
    ended = { code };
    poke();
  });
  const stop = (): void => killTree(child.pid);
  run.signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => undefined);
  child.stdin.end(run.stdin);

  try {
    for (;;) {
      const next = lines.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (failure !== undefined) throw failure;
      if (ended !== undefined) {
        if (ended.code !== 0 && !run.signal.aborted) throw new Error(`${run.name} ended with code ${ended.code}: ${stderrTail.trim().split("\n").slice(-3).join(" ")}`);
        return;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    run.signal.removeEventListener("abort", stop);
    if (ended === undefined) stop();
  }
}

/** A copy of an environment without the variables whose names match `drop`, so that a tool uses the user's plan sign-in and no API key. */
export function envWithout(env: Readonly<Record<string, string | undefined>>, drop: RegExp): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || drop.test(name)) continue;
    out[name] = value;
  }
  return out;
}
