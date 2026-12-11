// Runs a program the app does not own (the Docker command-line program) without a shell and without
// blocking the main process: the program and its arguments are given apart, so no text can turn into a
// second command, and the program runs as an ordinary asynchronous child (never a synchronous call,
// which would freeze the window while it waited). Tests give the code a fake CommandRunner instead.
import { spawn } from "node:child_process";

export interface RunOptions {
  /** Text written to the program's standard input, which is then closed. Without it, standard input is closed at once. */
  input?: string;
  /** Kills the program when it has run this long in all. */
  timeoutMs?: number;
  /** Kills the program when neither stream has printed anything for this long. */
  idleTimeoutMs?: number;
  /** The most bytes kept from each of standard output and standard error. Anything past it is read and dropped, and `outputCut` says so. */
  maxOutputBytes: number;
  /** Called for each whole line as it arrives, for progress. */
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  /** The program's exit code; null when it was killed or never started. */
  exitCode: number | null;
  /** True when the total or the idle limit ended the run. */
  timedOut: boolean;
  /** True when some output was dropped for being past `maxOutputBytes`. */
  outputCut: boolean;
  /** Set when the program could not be started at all, with the system's reason ("ENOENT" when it is not there); null otherwise. */
  startError: string | null;
  durationMs: number;
}

export interface CommandRunner {
  run(program: string, args: readonly string[], options: RunOptions): Promise<RunResult>;
}

/** Keeps the first `max` bytes of a stream and notes whether anything was dropped. */
class Capped {
  private readonly chunks: Buffer[] = [];
  private kept = 0;
  cut = false;
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  add(chunk: Buffer): void {
    const room = this.max - this.kept;
    if (chunk.length <= room) {
      this.chunks.push(chunk);
      this.kept += chunk.length;
      return;
    }
    if (room > 0) this.chunks.push(chunk.subarray(0, room));
    this.kept = this.max;
    this.cut = true;
  }
  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

/** Splits a stream into lines as the pieces arrive; a line ends at "\n", "\r\n" or a lone "\r" (a progress bar redrawing itself). */
class LineSplitter {
  private rest = "";
  private readonly onLine: (line: string) => void;
  constructor(onLine: (line: string) => void) {
    this.onLine = onLine;
  }
  push(text: string): void {
    const pieces = (this.rest + text).split(/\r\n|\n|\r/);
    this.rest = pieces.pop() ?? "";
    for (const line of pieces) if (line !== "") this.onLine(line);
  }
  end(): void {
    if (this.rest !== "") this.onLine(this.rest);
    this.rest = "";
  }
}

export const spawnRunner: CommandRunner = {
  run(program, args, options) {
    return new Promise<RunResult>((resolve) => {
      const started = Date.now();
      const out = new Capped(options.maxOutputBytes);
      const err = new Capped(options.maxOutputBytes);
      let timedOut = false;
      let startError: string | null = null;
      let finished = false;
      let totalTimer: NodeJS.Timeout | undefined;
      let idleTimer: NodeJS.Timeout | undefined;

      const lineOut = options.onLine === undefined ? undefined : new LineSplitter((line) => options.onLine?.(line, "stdout"));
      const lineErr = options.onLine === undefined ? undefined : new LineSplitter((line) => options.onLine?.(line, "stderr"));

      const child = spawn(program, [...args], { stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"], windowsHide: true, shell: false });

      const finish = (exitCode: number | null): void => {
        if (finished) return;
        finished = true;
        clearTimeout(totalTimer);
        clearTimeout(idleTimer);
        lineOut?.end();
        lineErr?.end();
        resolve({ stdout: out.text(), stderr: err.text(), exitCode, timedOut, outputCut: out.cut || err.cut, startError, durationMs: Date.now() - started });
      };
      const stop = (): void => {
        timedOut = true;
        child.kill();
      };
      const armIdle = (): void => {
        if (options.idleTimeoutMs === undefined) return;
        clearTimeout(idleTimer);
        idleTimer = setTimeout(stop, options.idleTimeoutMs);
      };
      if (options.timeoutMs !== undefined) totalTimer = setTimeout(stop, options.timeoutMs);
      armIdle();

      child.stdout?.on("data", (chunk: Buffer) => {
        armIdle();
        out.add(chunk);
        lineOut?.push(chunk.toString("utf8"));
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        armIdle();
        err.add(chunk);
        lineErr?.push(chunk.toString("utf8"));
      });
      child.on("error", (e: NodeJS.ErrnoException) => {
        startError = e.code ?? e.message;
        finish(null);
      });
      // 'close' comes after both streams have ended, so the output is complete.
      child.on("close", (code) => finish(code));

      if (options.input !== undefined && child.stdin !== null) {
        // The program may exit before it reads all its input (a broken pipe); that is not an error here.
        child.stdin.on("error", () => undefined);
        child.stdin.end(options.input);
      }
    });
  },
};
