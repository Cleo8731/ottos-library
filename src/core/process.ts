// A program the app starts and then talks to while it runs: Windows' installer (winget) for Git, and Claude Code's sign-in.
// The callers take a ProcessStarter, so a test can hand them a fake program that prints and ends when the test says.
import { spawn } from "node:child_process";

/** How a program ended. `code` is null when it never ran or was stopped by a signal. */
export interface ProcessExit {
  code: number | null;
  /** Set when the program could not be started at all: "not_found" when there is no such program, else "other". */
  startError?: "not_found" | "other";
}

/** A running program. */
export interface ProcessHandle {
  /** Calls the listener with each piece of the program's output (what it prints and what it reports as errors, together), as it comes. */
  onOutput(listener: (text: string) => void): void;
  /** Sends text to the program's input. Does nothing when the program has no open input or has ended. */
  write(text: string): void;
  /** Stops the program, and the programs it started. */
  kill(): void;
  /** Settles once, when the program has ended. It never rejects. */
  exited: Promise<ProcessExit>;
}

export interface StartOptions {
  env?: Record<string, string>;
  /** "open": the program's input is a pipe that `write` sends text to. "closed": the program's input is closed at once. */
  stdin: "open" | "closed";
}

export type ProcessStarter = (command: string, args: readonly string[], options: StartOptions) => ProcessHandle;

/** Starts a real program, with no console window. */
export const startProcess: ProcessStarter = (command, args, options) => {
  const listeners: ((text: string) => void)[] = [];
  let resolveExit: (exit: ProcessExit) => void = () => undefined;
  const exited = new Promise<ProcessExit>((resolve) => {
    resolveExit = resolve;
  });
  const child = spawn(command, [...args], {
    stdio: [options.stdin === "open" ? "pipe" : "ignore", "pipe", "pipe"],
    windowsHide: true,
    shell: false,
    ...(options.env === undefined ? {} : { env: options.env }),
  });
  const heard = (chunk: string): void => {
    for (const listener of listeners) listener(chunk);
  };
  child.stdout?.setEncoding("utf8").on("data", heard);
  child.stderr?.setEncoding("utf8").on("data", heard);
  // A write to a program that already ended is an error on the pipe, not something the app should crash on.
  child.stdin?.on("error", () => undefined);
  child.on("error", (e: NodeJS.ErrnoException) => resolveExit({ code: null, startError: e.code === "ENOENT" ? "not_found" : "other" }));
  child.on("close", (code) => resolveExit({ code }));
  return {
    onOutput: (listener) => void listeners.push(listener),
    write: (text) => {
      if (child.stdin !== null && !child.stdin.destroyed && child.stdin.writable) child.stdin.write(text);
    },
    kill: () => {
      if (child.pid === undefined) return;
      // On Windows a program's children outlive it, so the whole tree is stopped.
      if (process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
      else child.kill();
    },
    exited,
  };
};

/** Matches the colour and cursor codes a program prints, and the links some print around a web address (OSC 8). */
const ESCAPES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** Text with a terminal's escape codes taken out. */
export function stripEscapes(text: string): string {
  return text.replace(ESCAPES, "");
}

/** A program's line quoted inside a sentence, ending it with a full stop unless the line already ends a sentence of its own. */
export function quoteLine(line: string): string {
  return /[.!?]$/.test(line) ? `"${line}"` : `"${line}".`;
}

/**
 * The last line of a program's output that says something: no blank lines, no spinner frames ("-", "\", "|", "/") and no progress bars
 * (winget redraws its bar over one line with carriage returns). Null when there is none.
 */
export function lastOutputLine(output: string): string | null {
  const lines = stripEscapes(output)
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => /[A-Za-z]/.test(l) && !/[█▒░▓]/.test(l));
  return lines.at(-1) ?? null;
}
